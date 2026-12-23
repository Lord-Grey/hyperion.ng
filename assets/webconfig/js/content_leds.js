import { ledLayout } from './content_leds_layout.js';
import { ledPreview } from './ledPreview.js';

let onLedLayoutTab = false;
let ledBlacklist = [];
// Canonical layout = what the JSON tab represents, BEFORE the blacklist is applied.
// The blacklist is an overlay: final = blacklist(base). That keeps rule changes lossless and
// makes them work for generated and for custom (JSON) layouts alike.
let baseLeds = [];          // canonical layout without blacklist
let baseSource = 'JSON';    // who produced baseLeds: 'classic' | 'matrix' | 'JSON'
let finalLedArray = [];     // blacklist(baseLeds) or, on a generator tab preview, blacklist(generator output)
let previewSource = 'JSON'; // what the preview currently shows: 'classic' | 'matrix' | 'JSON'
let keystonePreviewReplaced = false; // keystone switch replaced a non-classic preview with the classic one
// External device properties, 2-dimensional array of [ledType][key].
// Module level on purpose: it is also used by functions outside of the document.ready callback
// (saveLedConfig, getProperties_device, updateElements, ...).
let devicesProperties = {};

// Safe access to the device specific options of the "leddevice" editor.
// json-editor can hand out nothing in two situations:
//  - the editor does not exist: getEditor() returns undefined (e.g. an optional property that was dropped)
//  - the editor exists, but getValue() returns undefined: the property's dependencies are not fulfilled
// Both return the fallback here instead of throwing.
function getSpecificOptionValue(key, fallback) {
  const deviceEditor = editors["leddevice"];
  if (!deviceEditor?.ready) {
    return fallback;
  }
  const value = deviceEditor.getEditor("root.specificOptions." + key)?.getValue();
  return value === undefined ? fallback : value;
}

function setSpecificOptionValue(key, value) {
  const deviceEditor = editors["leddevice"];
  if (!deviceEditor?.ready) {
    return;
  }
  deviceEditor.getEditor("root.specificOptions." + key)?.setValue(value);
}

const editors = {};
let customValidatorRegistered = false;

// Sync between the generators (classic/matrix) and the JSON tab:
//  - the JSON text is canonical: it is what gets saved
//  - generator edits write the JSON (debounced), manual JSON edits only update the preview
//  - tab clicks never write anything
let lastWrittenJson = null; // text we wrote ourselves, used to recognise our own echo in the watch
let pendingLeds = null;
let jsonWriteTimer = null;
let jsonPreviewTimer = null;
const JSON_WRITE_DEBOUNCE_MS = 200;
const JSON_PREVIEW_DEBOUNCE_MS = 250;

const devSPI = ['apa102', 'apa104', 'hd108', 'lpd6803', 'lpd8806', 'p9813', 'sk6812spi', 'sk6822spi', 'sk9822', 'ws2801', 'ws2812spi'];
const devFTDI = ['apa102_ftdi', 'sk6812_ftdi', 'ws2812_ftdi'];
const devRPiPWM = ['ws281x'];
const devRPiGPIO = ['piblaster'];
const devNET = ['atmoorb', 'cololight', 'fadecandy', 'homeassistant', 'philipshue', 'nanoleaf', 'razer', 'tinkerforge', 'tpm2net', 'udpe131', 'udpartnet', 'udpddp', 'udph801', 'udpraw', 'wled', 'yeelight'];
const devSerial = ['adalight', 'dmx', 'atmo', 'sedu', 'skydimo', 'tpm2', 'karate'];
const devHID = ['hyperionusbasp', 'lightpack', 'paintpack', 'rawhid', 'robobloq', 'usbrgb'];
// USB RGB controllers from the last discovery, with their headers' numbers, names and maximum LED counts.
let usbRgbControllers = [];

const infoTextDefault = '<span>' + $.i18n("conf_leds_device_info_log") + ' </span><a href="" onclick="SwitchToMenuItem(\'MenuItemLogging\')" style="cursor:pointer">' + $.i18n("main_menu_logging_token") + '</a>';

// One LED per line: line N+1 is LED N, which makes manual editing much easier
function formatLeds(ledArray) {
  if (!ledArray?.length) {
    return "[]";
  }
  return "[\n" + ledArray.map((led) => "  " + JSON.stringify(led)).join(",\n") + "\n]";
}

function writeLedsToJsonEditor(ledArray) {
  const ledsEditor = editors['ledConfig']?.getEditor('root.ledConfig.jsonLayout.leds');
  if (!ledsEditor || !editors['ledConfig'].ready) {
    return;
  }
  clearTimeout(jsonPreviewTimer); // a pending manual-edit preview would be stale now
  const text = formatLeds(ledArray);
  lastWrittenJson = text;         // the watch recognises this value as our own write
  ledsEditor.setValue(text);
}

// Debounced: dragging a keystone corner or typing in a field must not rewrite the Ace editor every frame
function setLedsAceValue(ledArray) {
  pendingLeds = ledArray;
  clearTimeout(jsonWriteTimer);
  jsonWriteTimer = setTimeout(flushLedsAceValue, JSON_WRITE_DEBOUNCE_MS);
}

function flushLedsAceValue() {
  clearTimeout(jsonWriteTimer);
  jsonWriteTimer = null;
  if (!pendingLeds) {
    return;
  }
  const leds = pendingLeds;
  pendingLeds = null;
  writeLedsToJsonEditor(leds);
}

// json-editor omits optional objects that were never set (advanced === undefined) and does not fill
// defaults into an empty {}, so the generators must not rely on layoutConfig.advanced being complete.
const CLASSIC_ADVANCED_DEFAULTS = {
  hdepth: 8, vdepth: 5, overlap: 0, edgegap: 0,
  ptlh: 0, ptlv: 0, ptrh: 100, ptrv: 0,
  pblh: 0, pblv: 100, pbrh: 100, pbrv: 100
};
const MATRIX_ADVANCED_DEFAULTS = { gapleft: 0, gapright: 0, gaptop: 0, gapbottom: 0 };

function withAdvanced(advanced, defaults) {
  const result = { ...defaults };
  Object.entries(advanced ?? {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      result[key] = value;
    }
  });
  return result;
}

// JSON text of the layout tab (the canonical layout as it would be saved)
function getJsonLayoutText() {
  return editors["ledConfig"]?.getEditor("root.ledConfig.jsonLayout.leds")?.getValue();
}

// Number of LEDs of the layout that would be saved. While the JSON is invalid (user is typing),
// the last valid layout is used.
function getLayoutLedCount() {
  try {
    const leds = JSON.parse(getJsonLayoutText() ?? "[]");
    if (Array.isArray(leds)) {
      return leds.length;
    }
  } catch {
    // invalid JSON, fall through
  }
  return baseLeds.length;
}

// Key of the layout tab that is currently active ("classic", "matrix", "jsonLayout", "ledBlacklist")
function getActiveLayoutKey() {
  const layoutEditor = editors["ledConfig"]?.getEditor("root.ledConfig");
  return layoutEditor?.rows?.find((row) => row.tab === layoutEditor.active_tab)?.key;
}

// Switch the LED layout editor to one of its tabs. Goes through the normal tab click (preview follows) and
// updates the keystone switch explicitly, so it does not depend on the tab click listeners being attached.
function activateLayoutTab(key) {
  const layoutEditor = editors["ledConfig"]?.getEditor("root.ledConfig");
  layoutEditor?.rows?.find((row) => row.key === key)?.tab?.click();
  updateKeystoneSwitch(key);
}

// Complete classic layout configuration plus its LEDs. `counts` carries the LED counts (and, if needed, the
// position), everything else gets its default. The configuration holds all members the server schema requires,
// so it can be saved as it is and also shown in the editors as it is. Whole numbers only: the editor fields are
// integers and the layout must have exactly as many LEDs as the counts add up to.
function buildSimpleClassicLayout(counts) {
  const classic = {
    top: 0, bottom: 0, left: 0, right: 0,
    glength: 0, gpos: 0, position: 0, reverse: false,
    startPadding: 0, endPadding: 0,
    ...counts,
    advanced: { ...CLASSIC_ADVANCED_DEFAULTS }
  };

  return {
    ledConfig: {
      classic,
      matrix: {
        ledshoriz: 1, ledsvert: 1, cabling: "snake", direction: "horizontal", start: "top-left",
        advanced: { ...MATRIX_ADVANCED_DEFAULTS }
      },
      ledBlacklist: [] // an overwritten layout starts without blacklist
    },
    leds: ledLayout.createClassicLedLayoutSimple(classic.top, classic.left, classic.right, classic.bottom, classic.position, classic.reverse)
  };
}

// Simple default layout for a number of hardware LEDs: all LEDs on the top edge
function createSimpleLayout(hardwareLedCount) {
  return buildSimpleClassicLayout({ top: hardwareLedCount });
}

// Default layout of a Cololight strip: its LEDs are distributed over the top and the two sides
function createCololightStripLayout(hardwareLedCount) {
  const side = Math.floor(hardwareLedCount / 4);
  return buildSimpleClassicLayout({
    top: hardwareLedCount - 2 * side,
    left: side,
    right: side,
    position: Math.round(hardwareLedCount / 4 * 3)
  });
}

// Reflect a freshly created simple layout in the layout editors, so that what the user sees is what gets saved:
//  - classic and matrix tabs get matching values (the classic values generate exactly these LEDs)
//  - the JSON tab holds the LEDs, they are the canonical layout, the preview shows them
//  - an overwritten layout starts without blacklist
//  - the classic tab is selected
function applySimpleLayoutToEditors({ ledConfig, leds }) {
  const ledConfigEditor = editors["ledConfig"];
  if (!ledConfigEditor?.ready) {
    return;
  }

  ledConfigEditor.getEditor("root.ledConfig.ledBlacklist")?.setValue(ledConfig.ledBlacklist ?? []);
  ledConfigEditor.getEditor("root.ledConfig.matrix")?.setValue(ledConfig.matrix);
  ledConfigEditor.getEditor("root.ledConfig.classic")?.setValue(ledConfig.classic);

  // The generator watchers above have just produced the same LEDs; commit the created ones as the canonical layout
  commitLayout(leds, "classic", { writeJson: true });
  flushLedsAceValue();
  activateLayoutTab("classic");
}

// Save the LED device configuration (submit button of the LED controller card).
// Checks the hardware LED count against the layout first and asks what to do if they differ.
function onLedDeviceSubmit(editor) {
  const hardwareLedCount = editor.getEditor("root.generalOptions.hardwareLedCount")?.getValue();
  const layoutLedCount = getLayoutLedCount();

  if (typeof hardwareLedCount !== "number" || hardwareLedCount === layoutLedCount) {
    saveLedConfig(false);
    return;
  }

  const backButton = { id: "btn_back", label: $.i18n("general_btn_back"), icon: "fa-chevron-left" };
  const overwriteButton = {
    id: "btn_overwrite", cls: "btn-danger", label: $.i18n("general_btn_overwrite"), icon: "fa-save",
    onClick: () => saveLedConfig(true) // replace the layout by a default one for the hardware LED count
  };

  if (hardwareLedCount > layoutLedCount) {
    // More hardware LEDs than on the layout
    showActionDialog({
      type: "warning",
      title: $.i18n("conf_leds_config_warning"),
      messages: [
        $.i18n("conf_leds_error_hwled_gt_layout", hardwareLedCount, layoutLedCount, hardwareLedCount - layoutLedCount),
        "<hr>",
        $.i18n("conf_leds_note_layout_overwrite", hardwareLedCount)
      ],
      buttons: [
        backButton,
        overwriteButton,
        {
          id: "btn_continue", cls: "btn-primary", label: $.i18n("general_btn_continue"), iconAfter: "fa-chevron-right",
          onClick: () => saveLedConfig(false) // keep the layout as it is
        }
      ]
    });
  } else {
    // Less hardware LEDs than on the layout
    showActionDialog({
      type: "error",
      title: $.i18n("conf_leds_config_error"),
      messages: [
        $.i18n("conf_leds_error_hwled_lt_layout", hardwareLedCount, layoutLedCount),
        "<hr>",
        $.i18n("conf_leds_note_layout_overwrite", hardwareLedCount)
      ],
      buttons: [{ ...backButton, cls: "btn-primary" }, overwriteButton]
    });
  }
}

function getPreviewOptions(source) {
  if (source !== 'classic') {
    return undefined;
  }
  const classic = editors["ledConfig"]?.getEditor("root.ledConfig.classic")?.getValue();
  return classic ? { keystonePoints: getKeystonePoints(classic) } : undefined;
}

// Show a layout in the preview with the blacklist applied. Does not touch the canonical layout.
function renderPreview(base, source, options = getPreviewOptions(source)) {
  finalLedArray = ledLayout.getBlackListLeds(base, ledBlacklist);
  previewSource = source;
  ledPreview.createLedPreview(finalLedArray, source, options);
}

// Make a layout canonical (this is what the JSON tab holds and what gets saved).
// writeJson=true also (debounced) writes blacklist(base) into the JSON editor.
function commitLayout(base, source, { writeJson = false, options } = {}) {
  baseLeds = base;
  baseSource = source;
  renderPreview(base, source, options);
  if (writeJson) {
    setLedsAceValue(finalLedArray);
  }
}

// Show a generator's output in the preview WITHOUT touching the JSON or the canonical layout,
// so merely looking at a tab (or enabling keystone correction) cannot overwrite manual JSON edits.
function previewGenerator(generator) {
  const vals = editors["ledConfig"]?.getEditor(`root.ledConfig.${generator}`)?.getValue();
  if (!vals) {
    return;
  }
  if (generator === 'classic') {
    createClassicLayout(vals, { writeJson: false });
  } else {
    createMatrixLayout(vals, { writeJson: false });
  }
}

// Keystone correction edits the classic generator, so it is offered on the classic tab only.
// Leaving that tab hides the switch and turns the correction off. This never renders anything itself:
// the caller shows the preview of the tab that was clicked.
function updateKeystoneSwitch(activeKey) {
  const item = document.getElementById('leds_prev_keystone_item');
  const input = document.getElementById('leds_prev_toggle_keystone_correction_area');
  if (!item || !input) {
    return;
  }

  const isClassic = activeKey === 'classic';
  if (isClassic) {
    item.style.removeProperty('display');
  } else {
    item.style.setProperty('display', 'none', 'important');
    if (input.checked) {
      input.checked = false;
      keystonePreviewReplaced = false;
      ledPreview.showKeystoneCorrectionArea(false);
    }
  }
}

// writeJson=true (default): the generator result becomes the canonical layout and is written to the JSON tab.
// writeJson=false: only preview it (used when a tab is merely shown, so it cannot overwrite manual JSON edits).
function createClassicLayout(layoutConfig, { writeJson = true } = {}) {
  const adv = withAdvanced(layoutConfig.advanced, CLASSIC_ADVANCED_DEFAULTS);

  let layoutParams = {
    ledstop: layoutConfig.top,
    ledsbottom: layoutConfig.bottom,
    ledsleft: layoutConfig.left,
    ledsright: layoutConfig.right,
    ledsglength: layoutConfig.glength,
    ledsgpos: layoutConfig.gpos,
    position: layoutConfig.position,
    reverse: layoutConfig.reverse,
    startPadding: layoutConfig.startPadding, // black LEDs before / after the frame
    endPadding: layoutConfig.endPadding,

    //advanced values
    ledsVDepth: adv.vdepth / 100,
    ledsHDepth: adv.hdepth / 100,
    edgeVGap: adv.edgegap / 100 / 2,
    overlap: adv.overlap / 100,

    //trapezoid values % -> float
    ptblh: adv.pblh / 100,
    ptblv: adv.pblv / 100,
    ptbrh: adv.pbrh / 100,
    ptbrv: adv.pbrv / 100,
    pttlh: adv.ptlh / 100,
    pttlv: adv.ptlv / 100,
    pttrh: adv.ptrh / 100,
    pttrv: adv.ptrv / 100,
  }

  const generated = ledLayout.createClassicLedLayout(layoutParams);
  console.log("Classic - generated LEDs:", generated.length);

  // NOTE: the former gap pos/length corrections wrote to #ip_cl_ledsgpos / #ip_cl_ledsglength,
  // which no longer exist. If still needed, set them via the editor, e.g.
  // editors['ledConfig'].getEditor('root.ledConfig.classic.gpos').setValue(mpos);

  const options = { keystonePoints: getKeystonePoints({ ...layoutConfig, advanced: adv }) };
  if (writeJson) {
    commitLayout(generated, 'classic', { writeJson: true, options });
  } else {
    renderPreview(generated, 'classic', options);
  }
}

function createMatrixLayout(layoutConfig, { writeJson = true } = {}) {
  const adv = withAdvanced(layoutConfig.advanced, MATRIX_ADVANCED_DEFAULTS);
  // Big thank you to RanzQ (Juha Rantanen) from Github for this script
  // https://raw.githubusercontent.com/RanzQ/hyperion-audio-effects/master/matrix-config.js

  console.log("content leds - createMatrixLayout with layoutConfig ", layoutConfig);

  const gaps = {
    //gap values % -> float
    left: adv.gapleft / 100,
    right: adv.gapright / 100,
    top: adv.gaptop / 100,
    bottom: adv.gapbottom / 100,
  }
  const generated = ledLayout.createMatrixLayout(layoutConfig.ledshoriz, layoutConfig.ledsvert, layoutConfig.cabling, layoutConfig.start, layoutConfig.direction, gaps);
  console.log("Matrix - generated LEDs:", generated.length);

  if (writeJson) {
    commitLayout(generated, 'matrix', { writeJson: true });
  } else {
    renderPreview(generated, 'matrix');
  }
}

// Keystone helpers -----------------------------------------------------------

function getKeystonePoints(classic) {
  const a = withAdvanced(classic.advanced, CLASSIC_ADVANCED_DEFAULTS);
  return {
    ptlh: a.ptlh, ptlv: a.ptlv, ptrh: a.ptrh, ptrv: a.ptrv,
    pbrh: a.pbrh, pbrv: a.pbrv, pblh: a.pblh, pblv: a.pblv
  };
}

const KEYSTONE_FIELDS = {
  tl: ['ptlh', 'ptlv'], tr: ['ptrh', 'ptrv'],
  br: ['pbrh', 'pbrv'], bl: ['pblh', 'pblv']
};

// Left corners must stay left of right corners, top corners above bottom corners
function clampKeystone(adv, corner, h, v) {
  const isLeft = corner === 'tl' || corner === 'bl';
  const isTop = corner === 'tl' || corner === 'tr';
  h = isLeft ? Math.min(h, adv.ptrh, adv.pbrh) : Math.max(h, adv.ptlh, adv.pblh);
  v = isTop ? Math.min(v, adv.pblv, adv.pbrv) : Math.max(v, adv.ptlv, adv.ptrv);
  return { h, v };
}

export function initLedsPage() {
  clearTimeout(jsonWriteTimer);
  clearTimeout(jsonPreviewTimer);
  jsonWriteTimer = null;
  jsonPreviewTimer = null;
  pendingLeds = null;
  onLedLayoutTab = false;
  keystonePreviewReplaced = false;

  // Destroy any JSONEditor / Choices instances left over from a previous visit
  destroyChoicesSelect('#leddevices');

  ['ledConfig', 'leddevice'].forEach((key) => {
    if (editors[key]) {
      try {
        editors[key].destroy();
      } catch {
        // Ignore teardown errors on already-detached DOM
      }
      delete editors[key];
    }
  });

  // translate
  performTranslation();

  // update instance listing
  updateHyperionInstanceListing();

  initializeUI();
  removeOverlay();


  function initializeUI() {

    setupImagePreview();

    //add intros
    if (globalThis.showOptHelp) {
      createHintH("intro", $.i18n('conf_leds_device_intro'), "leddevice_intro");
      createHintH("intro", $.i18n('conf_leds_layout_intro'), "layout_intro");
      $('#led_vis_help').html('<div><div class="led_ex" style="background-color:black;margin-right:5px;margin-top:3px"></div><div style="display:inline-block;vertical-align:top">' + $.i18n('conf_leds_layout_preview_l1') + '</div></div><div class="led_ex" style="background-color:grey;margin-top:3px;margin-right:2px"></div><div class="led_ex" style="background-color: rgb(169, 169, 169);margin-right:5px;margin-top:3px;"></div><div style="display:inline-block;vertical-align:top">' + $.i18n('conf_leds_layout_preview_l2') + '</div>');
    }
  }


  if (isInstanceRunning(globalThis.currentHyperionInstance)) {
    $("#leds_prev_toggle_live_video_item").show();
  } else {
    $("#leds_prev_toggle_live_video_item").hide();
  }

  //**************************************************
  // Handle LED-Layout Configuration
  //**************************************************

  // check access level and adjust ui
  if (storedAccess == "default") {
    $('#texfield_panel').toggle(false);
    $('#previewcreator').toggle(false);
  }

  // Wiki link
  $('#leds_wl').append('<p style="font-weight:bold">' + $.i18n('general_wiki_moreto', $.i18n('conf_leds_nav_label_ledlayout')) + buildWL("user/advanced/Advanced.html#led-layout", "Wiki") + '</p>');

  // Initialise from config. The saved LEDs already contain any blacklist (it is baked into the JSON),
  // so it is not applied again here; the blacklist only applies when a generator (re)creates the layout.
  ledBlacklist = globalThis.serverConfig.ledConfig.ledBlacklist || [];
  baseLeds = structuredClone(globalThis.serverConfig.leds ?? []);
  baseSource = 'JSON';
  finalLedArray = ledLayout.getBlackListLeds(baseLeds, ledBlacklist);
  previewSource = 'JSON';
  lastWrittenJson = formatLeds(baseLeds); // the start value below: recognised as "ours", so it never re-parses itself

  appendPanel('ledConfig', 'conf_leds_layout_definition', 'mdi mdi-dots-grid');

  if (!customValidatorRegistered) {
    JSONEditor.defaults.custom_validators.push(function (schema, value, path) {
      // Must match the string property itself: the parent object 'jsonLayout' has no format
      if (path !== 'root.ledConfig.jsonLayout.leds' || schema.format !== 'json' || typeof value !== 'string') {
        return [];
      }

      let parsed;
      try {
        parsed = JSON.parse(value);
      } catch (err) {
        return [{
          path,
          property: 'format',
          message: `Invalid JSON: ${err.message}`
        }];
      }

      const ledsSchema = globalThis.schema?.leds;
      if (!ledsSchema) {
        return [];
      }

      const schemaErrors = this._validateSchema(ledsSchema, parsed, 'leds');
      return schemaErrors.map((err) => ({
        path,
        property: err.property || 'schema',
        message: `${err.path}: ${err.message}`
      }));
    });
    customValidatorRegistered = true;
  }

  const combinedLedConfigSchema = structuredClone(globalThis.schema.ledConfig);
  combinedLedConfigSchema.properties.jsonLayout = {
    type: "object",
    title: "conf_leds_layout_json",
    propertyOrder: 4,
    required: true,
    options: {
      titleHidden: true,
    },
    properties: {
      leds: {
        type: "string",
        format: "json",
        title: "conf_leds_layout_generatedconf",
        propertyOrder: 4,
        options: {
          title: "LEDs",
          titleHidden: false,
          ace: {
            theme: "ace/theme/textmate",
            minLines: 20,
            maxLines: 35,
            tabSize: 2,
            useSoftTabs: true,
            showPrintMargin: false
          }
        }
      }
    }
  };

  console.log("combinedLedConfigSchema: ", { ledConfig: combinedLedConfigSchema });

  createEditor(editors, 'ledConfig', { ledConfig: combinedLedConfigSchema }, null, {
    bindDefaultChange: true, // validates the whole editor on every change and enables/disables the submit button
    bindSubmit: true,
    setconfig: true,
    useCard: true,
    startval: {
      ledConfig: {
        "jsonLayout": {
          "leds": lastWrittenJson
        }
      }
    },
    onSubmit: (editor) => {
      flushLedsAceValue(); // make sure a pending generator result is in the JSON editor before validating/saving

      if (editor.validate().length > 0) {
        return;
      }

      const layoutLedCount = getLayoutLedCount();
      const hardwareLedCount = editors["leddevice"]?.getEditor("root.generalOptions.hardwareLedCount")?.getValue();
      if (hardwareLedCount !== undefined && hardwareLedCount < layoutLedCount) {
        showInfoDialog('error', $.i18n("conf_leds_config_error"), $.i18n('conf_leds_error_hwled_lt_layout', hardwareLedCount, layoutLedCount));
        return;
      }

      saveLedConfig(false);
      //requestWriteConfig({ ledConfig, leds: parsedLeds });
    }
  });

  editors["ledConfig"].watch('root.ledConfig.classic', () => {
    if (!editors["ledConfig"].ready) {
      return;
    }

    const newVals = editors["ledConfig"].getEditor("root.ledConfig.classic").getValue();

    console.log("content leds - root.classic change :", newVals);
    createClassicLayout(newVals);
  });

  editors["ledConfig"].watch('root.ledConfig.matrix', () => {
    if (!editors["ledConfig"].ready) {
      return;
    }
    const newVals = editors["ledConfig"].getEditor("root.ledConfig.matrix").getValue();
    console.log("content leds - root.matrix change :", newVals);
    if (!newVals) return;
    createMatrixLayout(newVals);
  });


  editors["ledConfig"].watch('root.ledConfig.ledBlacklist', () => {
    if (!editors["ledConfig"].ready) {
      return;
    }
    ledBlacklist = editors["ledConfig"].getEditor("root.ledConfig.ledBlacklist")?.getValue() || [];

    // The blacklist is an overlay on the canonical layout (generated or custom JSON):
    // re-apply it to the pre-blacklist LEDs and write the result into the JSON tab.
    flushManualJsonPreview(); // make sure a just-typed JSON edit is part of the canonical layout first
    if (baseLeds.length > 0) {
      commitLayout(baseLeds, baseSource, { writeJson: true });
    }
  });

  // Keystone drag in the preview -> write the (clamped) value into the json-editor.
  // The editor watch above then re-renders the preview, which repositions the handles.
  ledPreview.setKeystoneChangeHandler((corner, { h, v }) => {
    const classicEditor = editors["ledConfig"]?.getEditor("root.ledConfig.classic");
    if (!classicEditor || !editors["ledConfig"].ready) {
      return;
    }

    const classic = classicEditor.getValue();
    const adv = withAdvanced(classic.advanced, CLASSIC_ADVANCED_DEFAULTS);
    const [hKey, vKey] = KEYSTONE_FIELDS[corner];
    const c = clampKeystone(adv, corner, h, v);
    if (classic.advanced && adv[hKey] === c.h && adv[vKey] === c.v) {
      return;
    }

    // One setValue on the classic object = one change event; also works if 'advanced' did not exist yet
    classicEditor.setValue({ ...classic, advanced: { ...adv, [hKey]: c.h, [vKey]: c.v } });
  });


  // Only errors of the JSON tab count here; problems in other tabs must not freeze the JSON preview
  const isJsonLayoutValid = () => {
    return editors["ledConfig"].validate().every((err) => !err.path?.startsWith('root.ledConfig.jsonLayout'));
  };

  // JSON tab -> preview. The JSON editor content is the source of truth for the preview.
  function renderJsonLayoutPreview() {
    const text = getJsonLayoutText();
    if (typeof text !== 'string' || text === '') {
      return;
    }

    // Text that we wrote ourselves (initial value, generator, blacklist change): the canonical layout is
    // already known. Re-parsing it would lose the pre-blacklist LEDs, so just show it.
    if (text === lastWrittenJson && baseLeds.length > 0) {
      renderPreview(baseLeds, 'JSON');
      return;
    }

    if (!isJsonLayoutValid()) {
      return; // keep showing the last good preview while the text is invalid
    }

    let leds;
    try {
      leds = JSON.parse(text);
    } catch {
      return;
    }
    if (!Array.isArray(leds)) {
      return;
    }

    commitLayout(leds, 'JSON'); // manual edit: new canonical layout, nothing is written back
  }

  const flushManualJsonPreview = () => {
    if (jsonPreviewTimer) {
      clearTimeout(jsonPreviewTimer);
      jsonPreviewTimer = null;
      renderJsonLayoutPreview();
    }
  };

  // Manual edits in the JSON tab: update the preview, never write back.
  // Our own writes (generator/blacklist -> JSON) are recognised by value and ignored.
  editors["ledConfig"].watch('root.ledConfig.jsonLayout.leds', () => {
    if (!editors["ledConfig"].ready) {
      return;
    }
    if (getJsonLayoutText() === lastWrittenJson) {
      return;
    }

    clearTimeout(jsonPreviewTimer);
    jsonPreviewTimer = setTimeout(() => {
      jsonPreviewTimer = null;
      renderJsonLayoutPreview();
    }, JSON_PREVIEW_DEBOUNCE_MS);
  });

  const updateLayoutPreview = (layoutType) => {
    if (layoutType === 'classic' || layoutType === 'matrix') {
      previewGenerator(layoutType);
    } else if (layoutType === 'jsonLayout') {
      renderJsonLayoutPreview();
    } else {
      renderConfiguredPreview(); // e.g. the blacklist tab: it applies to the canonical layout
    }
  };

  // Re-show the canonical layout (e.g. when returning to the LED page)
  const renderConfiguredPreview = () => {
    updateKeystoneSwitch(getActiveLayoutKey());

    const keystoneOn = document.getElementById('leds_prev_toggle_keystone_correction_area')?.checked;
    if (keystoneOn && getActiveLayoutKey() === 'classic') {
      previewGenerator('classic'); // keystone correction needs the classic output
      return;
    }

    if (baseLeds.length > 0) {
      renderPreview(baseLeds, baseSource);
      return;
    }

    const activeKey = getActiveLayoutKey();
    if (activeKey === 'classic' || activeKey === 'matrix' || activeKey === 'jsonLayout') {
      updateLayoutPreview(activeKey);
    }
  };

  editors["ledConfig"].on('ready', () => {
    // Wire the tabs first: a failing initial render below must not leave them without their handlers
    const layoutEditor = editors["ledConfig"].getEditor("root.ledConfig");
    if (layoutEditor && Array.isArray(layoutEditor.rows)) {
      updateKeystoneSwitch(getActiveLayoutKey());

      // One handler for every tab: first adapt the keystone switch, then show the clicked tab's preview
      layoutEditor.rows.forEach((row) => {
        if (!row.tab) {
          return;
        }

        row.tab.addEventListener('click', () => {
          updateKeystoneSwitch(row.key);
          updateLayoutPreview(row.key);
        });
      });
    }

    // Initial preview: render the configured (custom) JSON layout from the JSON editor itself
    try {
      renderJsonLayoutPreview();
      if (baseLeds.length === 0) {
        renderConfiguredPreview(); // no LEDs configured yet: fall back to the active generator tab
      }
    } catch (error) {
      console.error("Initial layout preview failed:", error);
    }
  });


  function setupImagePreview() {


    createSection('layoutPreview', $.i18n("conf_leds_layout_preview"), '', 'fa-search', null, {}, 'card-default', '');      //appendPanel('layoutPreview', 'conf_leds_layout_preview', 'fa-search');


    const layoutPreviewContainer = document.getElementById('editor_container_layoutPreview');

    if (!layoutPreviewContainer) {
      return;
    }

    layoutPreviewContainer.innerHTML = `
      <p id="previewcreator" style="font-weight:bold"></p>
      <p id="previewledcount" style="font-weight:bold"></p>
      <p id="previewledpower" style="font-weight:bold"></p>
      <div id="led_vis_help"></div>
      <div class="col-lg-12 st_helper" style="position:relative; padding-left:0px; padding-right:0px">
        <canvas id="image_preview" style="position:absolute; z-index:0"></canvas>
        <div id="keystone_correction_area" style="position:absolute; z-index:20;"></div>
        <div id="leds_preview"></div>
      </div>`;

    layoutPreviewContainer.closest('.card')?.querySelector('.card-header')?.insertAdjacentHTML(
      'beforeend',
      `<a href="#" class="fullscreen-btn float-end" role="button" title="Toggle fullscreen" style="color:inherit;">
        <i class="fa fa-expand fa-fw"></i>
      </a>`
    );
    performTranslation();

    const layoutPreviewSubmitButton = document.getElementById('btn_submit_layoutPreview');

    if (!layoutPreviewSubmitButton?.parentElement) {
      return;
    }

    if (layoutPreviewSubmitButton) {
      layoutPreviewSubmitButton.dataset.i18n = 'leds_prev_checklist';
      layoutPreviewSubmitButton.setAttribute('type', 'button');
      layoutPreviewSubmitButton.innerHTML = `<i class="fa fa-info-circle fa-fw"></i>${$.i18n('leds_prev_checklist')}`;
    }

    const layoutPreviewActionsContainer = layoutPreviewSubmitButton.parentElement;
    layoutPreviewActionsContainer.replaceChildren();
    layoutPreviewActionsContainer.style.textAlign = 'left';
    layoutPreviewActionsContainer.classList.add('d-flex', 'align-items-center', 'justify-content-between', 'w-100');

    const previewSwitchContainer = document.createElement('div');
    previewSwitchContainer.className = 'd-inline-flex align-items-center flex-wrap gap-4';

    const createSwitchItem = (input, label, id) => {
      const item = document.createElement('div');
      item.className = 'form-check form-switch form-switch-md d-inline-flex align-items-center gap-2 mb-0';
      if (id) {
        item.id = id;
      }
      item.appendChild(input);
      item.appendChild(label);
      previewSwitchContainer.appendChild(item);
      return item;
    };

    const ledsPreviewSwitchInput = document.createElement('input');
    ledsPreviewSwitchInput.className = 'form-check-input';
    ledsPreviewSwitchInput.setAttribute('role', 'switch');
    ledsPreviewSwitchInput.id = 'leds_prev_toggle_num';
    ledsPreviewSwitchInput.type = 'checkbox';
    ledsPreviewSwitchInput.setAttribute('switch', '');
    ledsPreviewSwitchInput.addEventListener('change', () => {
      ledPreview.showLedsPreview(ledsPreviewSwitchInput.checked);
    });

    const ledsPreviewSwitchLabel = document.createElement('label');
    ledsPreviewSwitchLabel.className = 'form-check-label';
    ledsPreviewSwitchLabel.setAttribute('for', ledsPreviewSwitchInput.id);
    ledsPreviewSwitchLabel.dataset.i18n = 'main_ledsim_btn_togglelednumber';
    ledsPreviewSwitchLabel.textContent = $.i18n('main_ledsim_btn_togglelednumber');

    createSwitchItem(ledsPreviewSwitchInput, ledsPreviewSwitchLabel, null);

    const livePreviewSwitchInput = document.createElement('input');
    livePreviewSwitchInput.className = 'form-check-input';
    livePreviewSwitchInput.setAttribute('role', 'switch');
    livePreviewSwitchInput.id = 'leds_prev_toggle_live_video';
    livePreviewSwitchInput.type = 'checkbox';
    livePreviewSwitchInput.setAttribute('switch', '');
    livePreviewSwitchInput.addEventListener('change', () => {
      ledPreview.showLivePreview(livePreviewSwitchInput.checked);
    });

    const livePreviewSwitchLabel = document.createElement('label');
    livePreviewSwitchLabel.className = 'form-check-label';
    livePreviewSwitchLabel.setAttribute('for', livePreviewSwitchInput.id);
    livePreviewSwitchLabel.dataset.i18n = 'main_ledsim_btn_togglelivevideo';
    livePreviewSwitchLabel.textContent = $.i18n('main_ledsim_btn_togglelivevideo');

    createSwitchItem(livePreviewSwitchInput, livePreviewSwitchLabel, 'leds_prev_toggle_live_video_item');

    const keystoneCorrectionPreviewSwitchInput = document.createElement('input');
    keystoneCorrectionPreviewSwitchInput.className = 'form-check-input';
    keystoneCorrectionPreviewSwitchInput.setAttribute('role', 'switch');
    keystoneCorrectionPreviewSwitchInput.id = 'leds_prev_toggle_keystone_correction_area';
    keystoneCorrectionPreviewSwitchInput.type = 'checkbox';
    keystoneCorrectionPreviewSwitchInput.setAttribute('switch', '');
    keystoneCorrectionPreviewSwitchInput.addEventListener('change', () => {
      const show = keystoneCorrectionPreviewSwitchInput.checked;

      if (show) {
        // The corners edit the classic generator, so they only make sense on its output.
        // If the preview currently shows something else (e.g. the custom JSON layout), switch it to the classic
        // preview first. This is preview-only: the JSON and the canonical layout stay untouched.
        keystonePreviewReplaced = previewSource !== 'classic';
        if (keystonePreviewReplaced) {
          previewGenerator('classic');
        }
      } else if (keystonePreviewReplaced) {
        // Go back to the layout that was shown before the switch was turned on
        keystonePreviewReplaced = false;
        if (baseLeds.length > 0) {
          renderPreview(baseLeds, baseSource);
        }
      }

      ledPreview.showKeystoneCorrectionArea(show);
    });

    const keystoneCorrectionPreviewSwitchLabel = document.createElement('label');
    keystoneCorrectionPreviewSwitchLabel.className = 'form-check-label';
    keystoneCorrectionPreviewSwitchLabel.setAttribute('for', keystoneCorrectionPreviewSwitchInput.id);
    keystoneCorrectionPreviewSwitchLabel.dataset.i18n = 'conf_leds_layout_btn_keystone';
    keystoneCorrectionPreviewSwitchLabel.textContent = $.i18n('conf_leds_layout_btn_keystone');

    const keystoneSwitchItem = createSwitchItem(keystoneCorrectionPreviewSwitchInput, keystoneCorrectionPreviewSwitchLabel, 'leds_prev_keystone_item');
    // Only meaningful on the classic tab: shown/hidden by updateKeystoneSwitch(), hidden until the editor is ready.
    // (Use the element reference: the container is not attached to the document yet at this point.)
    keystoneSwitchItem.style.setProperty('display', 'none', 'important');

    const checkListButton = document.createElement('button');
    checkListButton.id = 'leds_prev_checklist';
    checkListButton.type = 'button';
    checkListButton.className = 'btn btn-primary';
    checkListButton.innerHTML = '<i class="fa fa-info-circle fa-fw"></i><span data-i18n="conf_leds_layout_btn_checklist"></span>';
    checkListButton.querySelector('span').textContent = $.i18n('conf_leds_layout_btn_checklist');
    checkListButton.addEventListener('click', () => {
      ledPreview.showCheckList();
    });

    layoutPreviewActionsContainer.appendChild(previewSwitchContainer);
    layoutPreviewActionsContainer.appendChild(checkListButton);
  }

  // toggle right icon on "Advanced Settings" click
  $('#advanced_settings').on('click', function (e) {
    $('#advanced_settings_right_icon').toggleClass('fa-angle-down fa-angle-up');
  });

  // nav
  $('#leds_cfg_nav a[data-bs-toggle="tab"]').off().on('shown.bs.tab', function (e) {
    const target = $(e.target).attr("href") // activated tab
    if (target == "#menu_gencfg") {
      onLedLayoutTab = true;
      renderConfiguredPreview();
    } else {
      onLedLayoutTab = false;
      globalThis.dispatchEvent(new Event('resize')); // remove keystone correction lines
    }
  });

  //**************************************************
  // Handle LED-Device Configuration
  //**************************************************

  addJsonEditorHostValidation();

  JSONEditor.defaults.custom_validators.push(function (schema, value, path) {
    let errors = [];

    if (path === "root.specificOptions.segments.segmentList") {
      const overlapSegNames = validateWledSegmentConfig(value);
      if (overlapSegNames.length > 0) {
        errors.push({
          path: "root.specificOptions.segments",
          message: $.i18n('edt_dev_spec_segmentsOverlapValidation_error', overlapSegNames.length, overlapSegNames.join(', '))
        });
      }
    }
    return errors;
  });

  $("#leddevices").off().on("change", function () {
    const generalOptions = globalThis.serverSchema.properties.device;

    const ledType = $(this).val();
    const specificOptions = globalThis.serverSchema.properties.alldevices[ledType];

    // setconfig:false -> no start value. With setconfig:true the start value was {} (neither 'specificOptions' nor
    // 'generalOptions' exists in serverConfig) and json-editor then drops every property that is not marked
    // `required: true`. The values from the config are applied below, once the editor is ready.
    createEditor(editors, 'leddevice', {
      specificOptions: specificOptions,
      generalOptions: generalOptions,
    }, null, {
      bindDefaultChange: false, // the save button is enabled/disabled explicitly (discovery, test, validation)
      bindSubmit: true,
      submitButtonId: 'btn_submit_controller',
      onSubmit: onLedDeviceSubmit,
      setconfig: false,
      useCard: true
    });

    // The LED device wizards (wizards/LedDevice_*.js, LedDevice_utils.js) address the device editor through the
    // global "conf_editor". Keep it pointing at the editor that was just created.
    globalThis.conf_editor = editors["leddevice"];

    // json-editor builds asynchronously (editor.ready is false and getEditor() returns undefined right after
    // creation), so everything that needs the editor has to wait for the 'ready' event.
    // This listener is registered before the one below; json-editor calls listeners in registration order.
    editors["leddevice"].on('ready', function () {
      const device = globalThis.serverConfig.device;
      const isCurrentDevice = (device.type == ledType);

      const values_general = {};
      for (const key in device) {
        if (key != "type" && key in generalOptions.properties) values_general[key] = device[key];
      };
      editors["leddevice"].getEditor("root.generalOptions").setValue(values_general);

      if (isCurrentDevice) {
        const specificEditor = editors["leddevice"].getEditor("root.specificOptions");
        const specificOptions_val = specificEditor.getValue(); // schema defaults, as there was no start value
        const values_specific = {};
        for (const key in specificOptions_val) {
          values_specific[key] = (key in device) ? device[key] : specificOptions_val[key];
        };
        specificEditor.setValue(values_specific);
      };

      $("#info_container_text").html(infoTextDefault);

      // change save button state based on validation result
      editors["leddevice"].validate().length || globalThis.readOnlyMode ? $('#btn_submit_controller').prop('disabled', true) : $('#btn_submit_controller').prop('disabled', false);

      // LED controller specific wizards
      createLedDeviceWizards(ledType);
    });

    editors["leddevice"].on('ready', function () {
      let hwLedCountDefault = 1;
      let colorOrderDefault = "rgb";
      let filter = {};

      $('#btn_layout_controller').hide();
      $('#btn_test_controller').hide();

      switch (ledType) {
        case "wled":
        case "cololight":
        case "homeassistant":
        case "nanoleaf":
          showAllDeviceInputOptions("hostList", false);
        // falls through intentionally
        case "apa102":
        case "apa104":
        case "ws2801":
        case "lpd6803":
        case "lpd8806":
        case "p9813":
        case "sk6812spi":
        case "sk6822spi":
        case "sk9822":
        case "ws2812spi":
        case "piblaster":
        case "ws281x":
        case "hd108":

        //Serial devices
        case "adalight":
        case "atmo":
        case "dmx":
        case "karate":
        case "sedu":
        case "skydimo":
        case "tpm2":

        //FTDI devices
        case "apa102_ftdi":
        case "sk6812_ftdi":
        case "ws2812_ftdi":

        //HID devices
        case "robobloq":
        case "usbrgb":

          if (storedAccess === 'expert') {
            filter.discoverAll = true;
          }

          $('#btn_submit_controller').prop('disabled', true);

          discover_device(ledType, filter)
            .then(discoveryResult => {
              updateOutputSelectList(ledType, discoveryResult);
            })
            .then(discoveryResult => {
              if (ledType === "wled") {
                updateElementsWled(ledType);
              }
              else if (ledType === "usbrgb") {
                updateUsbRgbHeaders();
              }
            })
            .catch(error => {
              showNotification('danger', "Device discovery for " + ledType + " failed with error:" + error);
            });

          break;

        case "philipshue": {
          disableAutoResolvedGeneralOptions();

          const lightIds = getSpecificOptionValue("lightIds");
          if (Array.isArray(lightIds)) hwLedCountDefault = lightIds.length;
        }
          break;

        case "yeelight": {
          disableAutoResolvedGeneralOptions();

          const lights = getSpecificOptionValue("lights");
          if (Array.isArray(lights)) hwLedCountDefault = lights.length;
        }
          break;

        case "atmoorb": {
          disableAutoResolvedGeneralOptions();

          const orbIds = getSpecificOptionValue("orbIds");
          if (typeof orbIds === "string") {
            const configruedOrbIds = orbIds.trim();
            hwLedCountDefault = configruedOrbIds.length === 0 ? 0 : configruedOrbIds.split(",").map(Number).length;
          }
        }
          break;

        case "razer": {
          disableAutoResolvedGeneralOptions();
          colorOrderDefault = "bgr";

          const subType = getSpecificOptionValue("subType");
          if (subType !== undefined) {
            const params = { subType };
            getProperties_device(ledType, subType, params);
          }
        }
          break;

        default:
      }

      if (ledType !== globalThis.serverConfig.device.type) {
        let hwLedCount = editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount");
        if (hwLedCount) {
          hwLedCount.setValue(hwLedCountDefault);
        }
        let colorOrder = editors["leddevice"].getEditor("root.generalOptions.colorOrder");
        if (colorOrder) {
          colorOrder.setValue(colorOrderDefault);
        }
      }
    });

    editors["leddevice"].on('change', function () {
      // //Check, if device can be identified/tested and/or saved
      let canIdentify = false;
      let canSave = false;

      switch (ledType) {

        case "atmoorb":
        case "fadecandy":
        case "tinkerforge":
        case "tpm2net":
        case "udpe131":
        case "udpartnet":
        case "udpddp":
        case "udph801":
        case "udpraw": {
          const host = getSpecificOptionValue("host");
          if (host !== "") {
            canSave = true;
          }
        }
          break;

        case "adalight":
        case "atmo":
        case "karate":
        case "dmx":
        case "sedu":
        case "skydimo":
        case "tpm2": {
          let currentDeviceType = globalThis.serverConfig.device.type;
          if ($.inArray(currentDeviceType, devSerial) === -1) {
            canIdentify = true;
          } else {
            let output = getSpecificOptionValue("output");
            if (globalThis.serverConfig.device.output !== output) {
              canIdentify = true;
            }
          }

          const rate = getSpecificOptionValue("rate");
          if (rate > 0) {
            canSave = true;
          }
        }
          break;

        case "usbrgb": {
          const output = editors["leddevice"].getEditor("root.specificOptions.output").getValue();
          if (output !== "" && output !== "NONE" && output !== "SELECT") {
            // A configured USB RGB device would overwrite the identification pattern.
            canIdentify = window.serverConfig.device.type !== "usbrgb";
            canSave = true;
          }
        }
          break;

        case "robobloq": {
          const output = editors["leddevice"].getEditor("root.specificOptions.output").getValue();
          if (output !== "" && output !== "NONE" && output !== "SELECT") {
            canIdentify = true;
            canSave = true;
          }
        }
          break;

        case "philipshue": {
          const host = getSpecificOptionValue("host");
          const username = getSpecificOptionValue("username");
          if (host !== "" && username != "") {
            const useEntertainmentAPI = getSpecificOptionValue("useEntertainmentAPI");
            const clientkey = getSpecificOptionValue("clientkey");
            if (!useEntertainmentAPI || clientkey !== "") {
              canSave = true;
            }
          }
        }
          break;

        case "wled":
        case "cololight": {
          const hostList = getSpecificOptionValue("hostList");
          if (hostList !== "SELECT") {
            const host = getSpecificOptionValue("host");
            if (host !== "") {
              canIdentify = true;
              canSave = true;
            }
          }
        }
          break;

        case "nanoleaf": {
          const hostList = getSpecificOptionValue("hostList");
          if (hostList !== "SELECT") {
            const host = getSpecificOptionValue("host");
            const token = getSpecificOptionValue("token");
            if (host !== "" && token !== "") {
              canIdentify = true;
              canSave = true;
            }
          }
        }
          break;

        case "homeassistant": {
          const hostList = getSpecificOptionValue("hostList");
          if (hostList !== "SELECT") {
            const host = getSpecificOptionValue("host");
            const token = getSpecificOptionValue("token");
            const entityIds = getSpecificOptionValue("entityIds");
            if (host !== "" && token !== "" && entityIds) {
              canIdentify = true;
              canSave = true;
            }
          }
        }
          break;
        default:
          canSave = true;
      }

      if (editors["leddevice"].validate().length) {
        canSave = false;
      } else if (canIdentify) {
        $("#btn_test_controller").show();
        $('#btn_test_controller').prop('disabled', false);
      } else {
        $('#btn_test_controller').hide();
        $('#btn_test_controller').prop('disabled', true);
      }

      if (canSave) {
        if (!globalThis.readOnlyMode) {
          $('#btn_submit_controller').prop('disabled', false);
        }
      }
      else {
        $('#btn_submit_controller').prop('disabled', true);
      }

      globalThis.readOnlyMode ? $('#btn_cl_save').prop('disabled', true) : $('#btn_submit').prop('disabled', false);
      globalThis.readOnlyMode ? $('#btn_ma_save').prop('disabled', true) : $('#btn_submit').prop('disabled', false);
      globalThis.readOnlyMode ? $('#leds_custom_save').prop('disabled', true) : $('#btn_submit').prop('disabled', false);
    });

    editors["leddevice"].watch('root.specificOptions.hostList', () => {
      if (!editors["leddevice"].ready) return;
      const specOptPath = 'root.specificOptions.';

      //Disable General Options, as LED count will be resolved from device itself
      disableAutoResolvedGeneralOptions();

      const hostList = editors["leddevice"].getEditor("root.specificOptions.hostList");
      if (hostList) {
        const val = hostList.getValue();
        const host = editors["leddevice"].getEditor("root.specificOptions.host");
        let showOptions = true;

        switch (val) {
          case 'CUSTOM':
          case '':
            host.enable();
            //Populate existing host for current custom config
            if (ledType === globalThis.serverConfig.device.type) {
              host.setValue(globalThis.serverConfig.device.host);
            } else {
              host.setValue("");
            }
            break;
          case 'NONE':
            host.enable();
            //Trigger getProperties via host value
            editors["leddevice"].notifyWatchers(specOptPath + "host");
            break;
          case 'SELECT':
            host.setValue("");
            host.disable();
            showOptions = false;
            break;
          default:
            host.disable();
            host.setValue(val);
            //Trigger getProperties via host value
            editors["leddevice"].notifyWatchers(specOptPath + "host");
            break;
        }

        showAllDeviceInputOptions("hostList", showOptions);

        if (!host.isEnabled() && host.getValue().endsWith("._tcp.local")) {
          showInputOptionForItem(editors["leddevice"], 'specificOptions', 'host', false);
        }
      }
    });

    editors["leddevice"].watch('root.specificOptions.host', () => {
      if (!editors["leddevice"].ready) return;
      const host = getSpecificOptionValue("host");

      if (host === "") {
        editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(1);
        switch (ledType) {

          case "nanoleaf":
            $('#btn_wiz_holder').hide();
            break;
          default:
        }
      }
      else {
        let params = {};
        switch (ledType) {

          case "cololight":
            params = { host: host };
            getProperties_device(ledType, host, params);
            break;

          case "homeassistant":
            {
              const port = getSpecificOptionValue("port");
              const useSsl = getSpecificOptionValue("useSsl");
              const token = getSpecificOptionValue("token");
              if (token === "") {
                return;
              }

              params = { host, port, useSsl, token, filter: "states" };
              getProperties_device(ledType, host, params);
            }
            break;

          case "nanoleaf":
            {
              $('#btn_wiz_holder').show();

              const token = getSpecificOptionValue("token");
              if (token === "") {
                return;
              }
              params = { host, token };
              getProperties_device(ledType, host, params);
            }
            break;

          case "wled":
            //Ensure that elements are defaulted for new host
            updateElementsWled(ledType, host);
            params = { host: host };
            getProperties_device(ledType, host, params);
            break;

          case "udpraw":
            getProperties_device(ledType, host, params);
            break;

          default:
        }
      }
    });


    editors["leddevice"].watch('root.specificOptions.output', () => {
      if (!editors["leddevice"].ready) return;
      const output = getSpecificOptionValue("output");
      if (output === "NONE" || output === "SELECT" || output === "") {

        // Reset info container to default text when output is NONE, SELECT, or empty
        $("#info_container_text").html(infoTextDefault);

        $('#btn_submit_controller').prop('disabled', true);
        $('#btn_test_controller').prop('disabled', true);
        $('#btn_test_controller').hide();
        editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(1);
        showAllDeviceInputOptions("output", false);
      }
      else {
        showAllDeviceInputOptions("output", true);
        let params = {};
        switch (ledType) {
          case "atmo":
          case "karate":
            params = { serialPort: output };
            getProperties_device(ledType, output, params);
            break;
          case "robobloq":
            params = { output };
            getProperties_device(ledType, output, params);
            break;
          case "adalight":
          case "dmx":
          case "sedu":
          case "skydimo":
          case "tpm2":
          case "apa102":
          case "apa104":
          case "ws2801":
          case "lpd6803":
          case "lpd8806":
          case "p9813":
          case "sk6812spi":
          case "sk6822spi":
          case "sk9822":
          case "ws2812spi":
          case "piblaster":
          case "apa102_ftdi":
          case "sk6812_ftdi":
          case "ws2812_ftdi":
          case "hd108":
          default:
        }

        if ($.inArray(ledType, devSerial) != -1) {
          const rateList = getSpecificOptionValue("rateList");
          let showRate = false;
          if (rateList == "CUSTOM") {
            showRate = true;
          }
          showInputOptionForItem(editors["leddevice"], 'specificOptions', 'rate', showRate);
        }

        if (!editors["leddevice"].validate().length) {
          if (!globalThis.readOnlyMode) {
            $('#btn_submit_controller').prop('disabled', false);
          }
        }
      }
    });

    editors["leddevice"].watch('root.specificOptions.subType', () => {
      if (!editors["leddevice"].ready) return;
      const subType = getSpecificOptionValue("subType");
      let params = {};

      switch (ledType) {
        case "razer":
          params = { subType: subType };
          getProperties_device(ledType, subType, params);
          break;
        default:
      }
    });

    editors["leddevice"].watch('root.specificOptions.streamProtocol', () => {
      if (!editors["leddevice"].ready) return;
      const streamProtocol = getSpecificOptionValue("streamProtocol");

      switch (ledType) {
        case "adalight": {
          let rate;
          if (streamProtocol === globalThis.serverConfig.device.streamProtocol) {
            rate = globalThis.serverConfig.device.rate.toString();
          } else {
            // Set default rates per protocol type
            switch (streamProtocol) {
              case "2":
                rate = "2000000";
                break;
              case "0":
              case "1":
              default:
                rate = "115200";
            }
          }
          setSpecificOptionValue("rateList", rate);
        }
          break;
        case "wled": {
          const hardwareLedCount = editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").getValue();
          validateWledLedCount(hardwareLedCount);
        }
          break;
        default:
      }
    });

    editors["leddevice"].watch('root.specificOptions.rateList', () => {
      if (!editors["leddevice"].ready) return;
      const specOptPath = 'root.specificOptions.';
      const rateList = editors["leddevice"].getEditor("root.specificOptions.rateList");
      let rate = editors["leddevice"].getEditor("root.specificOptions.rate");

      if (rateList) {
        const val = rateList.getValue();
        switch (val) {
          case 'CUSTOM':
          case '':
            rate.enable();
            //Populate existing rate for current custom config
            if (ledType === globalThis.serverConfig.device.type) {
              rate.setValue(globalThis.serverConfig.device.rate);
            } else {
              rate.setValue("");
            }
            break;
          default:
            rate.disable();
            rate.setValue(val);
            //Trigger getProperties via rate value
            editors["leddevice"].notifyWatchers(specOptPath + "rate");
            break;
        }
      }
      showInputOptionForItem(editors["leddevice"], 'specificOptions', 'rate', rate.isEnabled());
    });

    editors["leddevice"].watch('root.specificOptions.token', () => {
      if (!editors["leddevice"].ready) return;
      const token = getSpecificOptionValue("token");

      if (token !== "") {
        let params = {};

        let host = "";
        switch (ledType) {
          case "homeassistant":
            {
              host = getSpecificOptionValue("host");
              if (host === "") {
                return
              }
              const port = getSpecificOptionValue("port");
              const useSsl = getSpecificOptionValue("useSsl");
              params = { host, port, useSsl, token, filter: "states" };
            }
            break;

          case "nanoleaf":
            {
              host = getSpecificOptionValue("host");
              if (host === "") {
                return;
              }
              params = { host, token };
            }
            break;
          default:
        }

        getProperties_device(ledType, host, params);
      }
    });

    editors["leddevice"].watch('root.specificOptions.port', () => {
      if (!editors["leddevice"].ready) return;

      const port = getSpecificOptionValue("port");
      if (port !== "") {
        let params = {};
        if (ledType === "homeassistant") {
          const host = getSpecificOptionValue("host");
          const token = getSpecificOptionValue("token");

          if (host === "" || token == "") {
            return
          }
          const useSsl = getSpecificOptionValue("useSsl");
          params = { host, port, useSsl, token, filter: "states" };

          getProperties_device(ledType, host, params);
        }
      }
    });

    editors["leddevice"].watch('root.specificOptions.useSsl', () => {
      if (!editors["leddevice"].ready) return;

      let params = {};
      if (ledType === "homeassistant") {
        const host = getSpecificOptionValue("host");
        const token = getSpecificOptionValue("token");

        if (host === "" || token == "") {
          return
        }
        const port = getSpecificOptionValue("port");
        const useSsl = getSpecificOptionValue("useSsl");
        params = { host, port, useSsl, token, filter: "states" };

        getProperties_device(ledType, host, params);
      }
    });

    //Yeelight
    editors["leddevice"].watch('root.specificOptions.lights', () => {
      if (!editors["leddevice"].ready) return;
      //Disable General Options, as LED count will be resolved from number of lights configured
      disableAutoResolvedGeneralOptions();

      let hwLedCount = editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount")
      const lights = getSpecificOptionValue("lights");
      if (hwLedCount && Array.isArray(lights)) {
        hwLedCount.setValue(lights.length);
      }
    });

    //Philips Hue
    editors["leddevice"].watch('root.specificOptions.lightIds', () => {
      if (!editors["leddevice"].ready) return;
      //Disable General Options, as LED count will be resolved from number of lights configured
      disableAutoResolvedGeneralOptions();

      let hwLedCount = editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount")
      const lightIds = getSpecificOptionValue("lightIds");
      if (hwLedCount && Array.isArray(lightIds)) {
        hwLedCount.setValue(lightIds.length);
      }
    });

    //Atmo Orb
    editors["leddevice"].watch('root.specificOptions.orbIds', () => {
      if (!editors["leddevice"].ready) return;
      //Disable General Options, as LED count will be resolved from number of lights configured
      disableAutoResolvedGeneralOptions();

      let hwLedCount = editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount")
      const orbIds = getSpecificOptionValue("orbIds");
      if (hwLedCount && typeof orbIds === "string") {
        let lights = 0;
        const configruedOrbIds = orbIds.trim();
        if (configruedOrbIds.length !== 0) {
          lights = configruedOrbIds.split(",").map(Number);
        }
        hwLedCount.setValue(lights.length);
      }
    });

    //WLED
    editors["leddevice"].watch('root.specificOptions.segments.segmentList', () => {
      if (!editors["leddevice"].ready) return;

      //Update hidden streamSegmentId element
      const selectedSegment = getSpecificOptionValue("segments.segmentList");
      const streamSegmentId = Number.parseInt(selectedSegment);
      setSpecificOptionValue("segments.streamSegmentId", streamSegmentId);

      if (devicesProperties[ledType]) {
        const host = getSpecificOptionValue("host");
        const ledDeviceProperties = devicesProperties[ledType][host];

        if (ledDeviceProperties) {
          let hardwareLedCount = 1;
          if (streamSegmentId > -1) {
            // Set hardware LED count to segment length
            if (ledDeviceProperties.state) {
              const segments = ledDeviceProperties.state.seg;
              const segmentConfig = segments.find(seg => seg.id == streamSegmentId);
              hardwareLedCount = segmentConfig.len;
            }
          } else if (ledDeviceProperties.info) {
            //"Use main segment only" is disabled, i.e. stream to all LEDs
            hardwareLedCount = ledDeviceProperties.info.leds.count;
          }
          editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(hardwareLedCount);
        }
      }
    });

    editors["leddevice"].watch('root.specificOptions.whiteAlgorithm', () => {
      if (!editors["leddevice"].ready) return;
      const hardwareLedCount = editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").getValue();
      switch (ledType) {
        case "wled":
          validateWledLedCount(hardwareLedCount);
          break;
        case "udpraw":
          validateUdpRawLedCount(hardwareLedCount);
          break;
        case "usbrgb":
          updateUsbRgbHeaders();
          validateUsbRgbLedCount(hardwareLedCount);
          break;
        default:
      }
    });

    //Handle Hardware Led Count constraint list
    editors["leddevice"].watch('root.generalOptions.hardwareLedCountList', () => {
      if (!editors["leddevice"].ready) return;
      const hwLedCountSelected = editors["leddevice"].getEditor("root.generalOptions.hardwareLedCountList").getValue();
      editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(Number(hwLedCountSelected));
    });

    //Handle Hardware Led update and constraints
    editors["leddevice"].watch('root.generalOptions.hardwareLedCount', () => {
      if (!editors["leddevice"].ready) return;
      const hardwareLedCount = editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").getValue();
      switch (ledType) {
        case "wled":
          validateWledLedCount(hardwareLedCount);
          break;
        case "udpraw":
          validateUdpRawLedCount(hardwareLedCount);
          break;
        case "usbrgb":
          validateUsbRgbLedCount(hardwareLedCount);
          break;
        default:
      }
    });

    editors["leddevice"].watch('root.specificOptions.header', () => {
      if (!editors["leddevice"].ready) return;
      if (ledType === "usbrgb") {
        validateUsbRgbLedCount(editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").getValue());
      }
    });
    editors["leddevice"].watch('root.specificOptions.output', () => {
      if (!editors["leddevice"].ready) return;
      if (ledType === "usbrgb") {
        updateUsbRgbHeaders();
      }
    });

    editors["leddevice"].watch('root.specificOptions.entityIds', () => {
      if (!editors["leddevice"].ready) return;
      const entityIds = getSpecificOptionValue("entityIds", []);
      if (Array.isArray(entityIds) && entityIds.length > 0) {
        $('#btn_test_controller').prop('disabled', false);
      } else {
        $('#btn_test_controller').prop('disabled', true);
      }
    });

  });

  //philipshueentertainment backward fix
  if (globalThis.serverConfig.device.type == "philipshueentertainment") globalThis.serverConfig.device.type = "philipshue";

  // create led device selection
  const ledDevices = globalThis.serverInfo.ledDevices.available;

  const optArr = [[]];
  optArr[1] = [];
  optArr[2] = [];
  optArr[3] = [];
  optArr[4] = [];
  optArr[5] = [];
  optArr[6] = [];

  for (const element of ledDevices) {
    if ($.inArray(element, devSPI) != -1)
      optArr[0].push(element);
    else if ($.inArray(element, devRPiPWM) != -1)
      optArr[1].push(element);
    else if ($.inArray(element, devRPiGPIO) != -1)
      optArr[2].push(element);
    else if ($.inArray(element, devNET) != -1)
      optArr[3].push(element);
    else if ($.inArray(element, devSerial) != -1)
      optArr[4].push(element);
    else if ($.inArray(element, devHID) != -1)
      optArr[4].push(element);
    else if (element.endsWith("_ftdi")) {
      const title = element.replace('_ftdi', '');
      optArr[5].push(element + ":" + title);
    }
    else
      optArr[6].push(element);
  }

  $("#leddevices").append(createSel(optArr[0], $.i18n('conf_leds_optgroup_SPI')));
  $("#leddevices").append(createSel(optArr[1], $.i18n('conf_leds_optgroup_RPiPWM')));
  $("#leddevices").append(createSel(optArr[2], $.i18n('conf_leds_optgroup_RPiGPIO')));
  $("#leddevices").append(createSel(optArr[3], $.i18n('conf_leds_optgroup_network')));
  $("#leddevices").append(createSel(optArr[4], $.i18n('conf_leds_optgroup_usb')));
  $("#leddevices").append(createSel(optArr[5], $.i18n('conf_leds_optgroup_ftdi'), true));

  if (storedAccess === 'expert' || globalThis.serverConfig.device.type === "file") {
    $("#leddevices").append(createSel(optArr[6], $.i18n('conf_leds_optgroup_other')));
  }

  $("#leddevices").val(globalThis.serverConfig.device.type);
  $("#leddevices").trigger("change");

  initChoicesSelect("#leddevices", {
    searchPlaceholderValue: $.i18n('edt_conf_search_controller')
  });

  // Generate layout for LED-Device
  $("#btn_layout_controller").off().on("click", function () {
    const ledType = $("#leddevices").val();
    let isGenerated = false;

    switch (ledType) {
      case "nanoleaf": {
        const host = getSpecificOptionValue("host");
        const ledDeviceProperties = devicesProperties[ledType][host];
        if (ledDeviceProperties) {
          const panelOrderTopDown = getSpecificOptionValue("panelOrderTopDown") === "top2down";
          const panelOrderLeftRight = getSpecificOptionValue("panelOrderLeftRight") === "left2right";
          const ledArray = nanoleafGeneratelayout(ledDeviceProperties.panelLayout, panelOrderTopDown, panelOrderLeftRight);
          console.log("Generated LED array: ", ledArray);
          // Same path as the classic/matrix generators: it becomes the canonical layout (preview + JSON tab).
          // Writing only the JSON text would leave the preview and the canonical layout unchanged.
          commitLayout(ledArray, 'JSON', { writeJson: true });
          flushLedsAceValue();              // write the JSON right away, the user is about to look at it
          activateLayoutTab('jsonLayout');  // show the generated layout in the JSON tab
          isGenerated = true;
        }
      }
        break;
      default:
    }

    if (isGenerated) {
      showInfoDialog('success', "", $.i18n('conf_leds_layout_generation_success'));
    } else {
      showInfoDialog('error', "", $.i18n('conf_leds_layout_generation_error'));
    }
  });

  // Identify/ Test LED-Device
  $("#btn_test_controller").off().on("click", function () {
    const ledType = $("#leddevices").val();
    let params = {};

    switch (ledType) {
      case "cololight":
      case "wled":
        {
          const host = getSpecificOptionValue("host");
          params = { host: host };
        }
        break;

      case "homeassistant":
        {
          const host = getSpecificOptionValue("host");
          const port = getSpecificOptionValue("port");
          const useSsl = getSpecificOptionValue("useSsl");
          const token = getSpecificOptionValue("token");
          const entityIds = getSpecificOptionValue("entityIds");
          params = { host, port, useSsl, token, entity_id: entityIds };
        }
        break;

      case "nanoleaf":
        {
          const host = getSpecificOptionValue("host");
          const token = getSpecificOptionValue("token");
          params = { host, token };
        }
        break;

      case "robobloq":
      case "usbrgb":
        params = Object.assign(
          {},
          editors["leddevice"].getEditor("root.generalOptions").getValue(),
          editors["leddevice"].getEditor("root.specificOptions").getValue()
        );
        if (ledType === "usbrgb") {
          params.header = selectedUsbRgbHeader();
        }
        break;

      case "adalight":
      case "skydimo":
        {
          const currentLedCount = editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").getValue();
          params = Object.assign(editors["leddevice"].getEditor("root.generalOptions").getValue(),
            editors["leddevice"].getEditor("root.specificOptions").getValue(),
            { currentLedCount }
          );
        }
        break;
      default:
    }

    identify_device(ledType, params);
  });

  removeOverlay();
}

function saveLedConfig(genDefLayout = false) {
  const ledType = $("#leddevices").val();
  let result = { device: {} };

  const general = editors["leddevice"].getEditor("root.generalOptions").getValue();
  const specific = editors["leddevice"].getEditor("root.specificOptions").getValue();
  for (let key in general) {
    result.device[key] = general[key];
  }

  for (let key in specific) {
    result.device[key] = specific[key];
  }
  result.device.type = ledType;

  let ledConfig = {};
  let leds = [];
  let simpleLayout = null; // set when the layout is to be overwritten by a simple default layout

  const hardwareLedCount = editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").getValue();
  result.device.hardwareLedCount = hardwareLedCount;

  // Special handling per LED-type
  switch (ledType) {
    case "cololight": {

      const host = getSpecificOptionValue("host");
      if (globalThis.serverConfig.device.type !== ledType) {
        //smoothing off, if new device
        result.smoothing = { enable: false };
      }

      if (genDefLayout === true) {
        simpleLayout = devicesProperties[ledType]?.[host]?.modelType === "Strip"
          ? createCololightStripLayout(hardwareLedCount)
          : createSimpleLayout(hardwareLedCount);
      }
    }
      break;

    case "homeassistant":
    case "nanoleaf":
    case "wled":
    case "yeelight":
      if (globalThis.serverConfig.device.type !== ledType) {
        //smoothing off, if new device
        result.smoothing = { enable: false };
      }
    // falls through intentionally
    case "adalight":
    case "atmo":
    case "dmx":
    case "karate":
    case "sedu":
    case "skydimo":
    case "tpm2":
    case "apa102":
    case "apa104":
    case "ws2801":
    case "lpd6803":
    case "lpd8806":
    case "p9813":
    case "sk6812spi":
    case "sk6822spi":
    case "sk9822":
    case "ws2812spi":
    case "piblaster":
    case "apa102_ftdi":
    case "sk6812_ftdi":
    case "ws2812_ftdi":
    case "hd108":
    default:
      if (genDefLayout === true) {
        simpleLayout = createSimpleLayout(hardwareLedCount);
      }
      break;
  }

  if (genDefLayout === true && simpleLayout) {
    // Overwrite: the simple layout replaces the layout. Put it into the layout editors (JSON tab, generator values,
    // blacklist, classic tab selected); it is saved from there, like any other layout.
    applySimpleLayoutToEditors(simpleLayout);
  }

  // The layout (configuration and LEDs) always comes from the layout editors, so it holds every member the server
  // schema requires, and what is saved is what the user sees. The blacklist applies as in the preview.
  if (editors["ledConfig"]?.ready) {
    const { jsonLayout, ...ledConfig } = editors["ledConfig"].getEditor("root.ledConfig").getValue();

    let layoutLeds;
    try {
      layoutLeds = JSON.parse(jsonLayout.leds);
    } catch (error) {
      activateLayoutTab("jsonLayout");
      showNotification("danger", i18nOr("conf_leds_layout_json_invalid", "The layout is not valid JSON and cannot be saved:") + " " + error.message);
      return false;
    }

    result.ledConfig = ledConfig;
    result.leds = ledLayout.getBlackListLeds(layoutLeds, ledBlacklist);
  } else if (simpleLayout) {
    result.ledConfig = simpleLayout.ledConfig;
    result.leds = simpleLayout.leds;
  }

  // No page reload: hyperion.js sends the configuration and reports a rejection by the server to the user
  requestWriteConfig(result);
  return true;
}

// Text of an i18n key, or the given fallback while the key is not part of the language files (yet)
function i18nOr(key, fallback) {
  const text = $.i18n(key);
  return (!text || String(text).includes(key)) ? fallback : text;
}

// build dynamic enum for hosts or output paths
const updateOutputSelectList = function (ledType, discoveryInfo) {
  // Only update, if ledType is equal of selected controller type and discovery info exists
  if (ledType !== $("#leddevices").val() || !discoveryInfo.devices) {
    return;
  }

  let addSchemaElements = {
  };

  let key;
  const enumVals = [];
  const enumTitleVals = [];
  let enumDefaultVal = "";
  let addSelect = false;
  let addCustom = false;

  let ledTypeGroup;

  if ($.inArray(ledType, devNET) != -1) {
    ledTypeGroup = "devNET";
  } else if ($.inArray(ledType, devSerial) != -1) {
    ledTypeGroup = "devSerial";
  } else if ($.inArray(ledType, devHID) != -1) {
    ledTypeGroup = "devHID";
  } else if ($.inArray(ledType, devSPI) != -1) {
    ledTypeGroup = "devSPI";
  } else if ($.inArray(ledType, devFTDI) != -1) {
    ledTypeGroup = "devFTDI";
  } else if ($.inArray(ledType, devRPiGPIO) != -1) {
    ledTypeGroup = "devRPiGPIO";
  } else if ($.inArray(ledType, devRPiPWM) != -1) {
    ledTypeGroup = "devRPiPWM";
  }

  switch (ledTypeGroup) {
    case "devNET":
      key = "hostList";

      if (discoveryInfo.devices.length === 0) {
        enumVals.push("NONE");
        enumTitleVals.push($.i18n('edt_dev_spec_devices_discovered_none'));
      }
      else {
        let discoveryMethod = "ssdp";
        if (discoveryInfo.discoveryMethod) {
          discoveryMethod = discoveryInfo.discoveryMethod;
        }

        for (const device of discoveryInfo.devices) {
          let name;
          let host;

          if (discoveryMethod === "ssdp") {
            host = device.ip;
          }
          else {
            host = device.service;
          }

          switch (ledType) {
            case "nanoleaf":
              if (discoveryMethod === "ssdp") {
                name = device.other["nl-devicename"] + " (" + host + ")";
              }
              else {
                name = device.name;
              }
              break;
            default:
              if (discoveryMethod === "ssdp") {
                name = device.hostname + " (" + host + ")";
              }
              else {
                name = device.name;
              }
              break;
          }

          enumVals.push(host);
          enumTitleVals.push(name);
        }

        //Always allow to add custom configuration
        addCustom = true;
        // Select configured device
        const configuredDeviceType = globalThis.serverConfig.device.type;
        const configuredHost = globalThis.serverConfig.device.hostList;
        if (ledType === configuredDeviceType) {
          if ($.inArray(configuredHost, enumVals) != -1) {
            enumDefaultVal = configuredHost;
          } else if (configuredHost === "CUSTOM") {
            enumDefaultVal = "CUSTOM";
          } else {
            addSelect = true;
          }
        }
        else {
          addSelect = true;
        }
      }
      break;

    case "devSerial":
      key = "output";

      if (discoveryInfo.devices.length == 0) {
        enumVals.push("NONE");
        enumTitleVals.push($.i18n('edt_dev_spec_devices_discovered_none'));
        $('#btn_submit_controller').prop('disabled', true);
        showAllDeviceInputOptions(key, false);
      }
      else {
        switch (ledType) {
          case "adalight":
          case "atmo":
          case "dmx":
          case "karate":
          case "sedu":
          case "skydimo":
          case "tpm2":
            {
              for (const device of discoveryInfo.devices) {
                if (device.udev || device.byId) {
                  enumVals.push(device.systemLocation);
                } else {
                  enumVals.push(device.portName);
                }
                enumTitleVals.push(device.portName + " (" + device.vendorIdentifier + "|" + device.productIdentifier + ") - " + device.manufacturer);
              }

              // Select configured device
              const configuredDeviceType = globalThis.serverConfig.device.type;
              const configuredOutput = globalThis.serverConfig.device.output;
              if (ledType === configuredDeviceType) {
                if ($.inArray(configuredOutput, enumVals) == -1) {
                  enumVals.push(globalThis.serverConfig.device.output);
                  enumDefaultVal = configuredOutput;
                } else {
                  enumDefaultVal = configuredOutput;
                }
              }
              else {
                addSelect = true;
              }
              break;
            }
          default:
        }
      }
      break;

    case "devHID": {
      key = "output";
      // A configured USB RGB device stays selectable while its controller is not found.
      const keepConfigured = ledType === "usbrgb" && ledType === window.serverConfig.device.type;

      if (discoveryInfo.devices.length === 0 && !keepConfigured) {
        enumVals.push("NONE");
        enumTitleVals.push($.i18n('edt_dev_spec_devices_discovered_none'));
        $('#btn_submit_controller').prop('disabled', true);
        showAllDeviceInputOptions(key, false);
      }
      else {
        // The device finds its controller itself when the output is "auto".
        if (ledType === "usbrgb") {
          usbRgbControllers = discoveryInfo.devices;
          enumVals.push("auto");
          enumTitleVals.push($.i18n('edt_conf_enum_automatic'));
          showUsbRgbControllerErrors(usbRgbControllers);
        }
        for (const device of discoveryInfo.devices) {
          enumVals.push(device.path);

          let title = device.product || device.manufacturer || "HID";
          if (device.board) {
            title = [device.vendor, device.board].filter(Boolean).join(" ");
          }
          if (device.serialNumber) {
            title += " - " + device.serialNumber;
          }

          const identifiers = [device.vendorIdentifier, device.productIdentifier].filter(Boolean);
          if (identifiers.length > 0) {
            title += " (" + identifiers.join("|") + ")";
          }
          if (device.error) {
            title = $.i18n('edt_dev_spec_usbrgb_controller_unusable', title);
          }
          enumTitleVals.push(title);
        }

        const configuredDeviceType = window.serverConfig.device.type;
        const configuredOutput = window.serverConfig.device.output;
        if (ledType === configuredDeviceType) {
          if ($.inArray(configuredOutput, enumVals) != -1) {
            enumDefaultVal = configuredOutput;
          } else if (configuredOutput) {
            enumVals.push(configuredOutput);
            enumTitleVals.push(configuredOutput);
            enumDefaultVal = configuredOutput;
          }
        }
        else if (ledType === "usbrgb") {
          enumDefaultVal = "auto";
        }
        else {
          addSelect = true;
        }
      }
      break;
    }

    case "devFTDI":
      key = "output";

      if (discoveryInfo.devices.length == 0) {
        enumVals.push("NONE");
        enumTitleVals.push($.i18n('edt_dev_spec_devices_discovered_none'));
        $('#btn_submit_controller').prop('disabled', true);
        showAllDeviceInputOptions(key, false);
      }
      else {
        switch (ledType) {
          case "ws2812_ftdi":
          case "sk6812_ftdi":
          case "apa102_ftdi":
            {
              for (const device of discoveryInfo.devices) {
                enumVals.push(device.ftdiOpenString);

                let title = "FTDI";
                if (device.manufacturer) {
                  title = device.manufacturer;
                }

                if (device.serialNumber) {
                  title += " - " + device.serialNumber;
                }
                title += " (" + device.vendorIdentifier + "|" + device.productIdentifier + ")";

                if (device.description) {
                  title += " " + device.description;
                }

                enumTitleVals.push(title);
              }

              // Select configured device
              const configuredDeviceType = globalThis.serverConfig.device.type;
              const configuredOutput = globalThis.serverConfig.device.output;
              if (ledType === configuredDeviceType) {
                if ($.inArray(configuredOutput, enumVals) == -1) {
                  enumVals.push(globalThis.serverConfig.device.output);
                  enumDefaultVal = configuredOutput;
                } else {
                  enumDefaultVal = configuredOutput;
                }
              }
              else {
                addSelect = true;
              }

              break;
            }
          default:
        }
      }
      break;

    case "devSPI":
    case "devRPiGPIO":
      key = "output";

      if (discoveryInfo.devices.length == 0) {
        enumVals.push("NONE");
        enumTitleVals.push($.i18n('edt_dev_spec_devices_discovered_none'));
        $('#btn_submit_controller').prop('disabled', true);
        showAllDeviceInputOptions(key, false);
      }
      else {
        switch (ledType) {
          case "apa102":
          case "apa104":
          case "ws2801":
          case "lpd6803":
          case "lpd8806":
          case "p9813":
          case "sk6812spi":
          case "sk6822spi":
          case "sk9822":
          case "ws2812spi":
          case "hd108":
          case "piblaster":
            {
              for (const device of discoveryInfo.devices) {
                enumVals.push(device.systemLocation);
                enumTitleVals.push(device.deviceName + " (" + device.systemLocation + ")");
              }

              // Select configured device
              const configuredDeviceType = globalThis.serverConfig.device.type;
              const configuredOutput = globalThis.serverConfig.device.output;
              if (ledType === configuredDeviceType && $.inArray(configuredOutput, enumVals) != -1) {
                enumDefaultVal = configuredOutput;
              }
              else {
                addSelect = true;
              }
              break;
            }
          default:
        }
      }
      break;
    case "devRPiPWM":
      key = ledType;

      if (!discoveryInfo.isUserAdmin) {
        enumVals.push("NONE");
        enumTitleVals.push($.i18n('edt_dev_spec_devices_discovered_none'));
        $('#btn_submit_controller').prop('disabled', true);
        showAllDeviceInputOptions(key, false);

        $("#info_container_text").html($.i18n("conf_leds_info_ws281x"));
      }
      break;
    default:
  }

  if (enumVals.length > 0) {
    updateJsonEditorSelection(editors["leddevice"], 'root.specificOptions', {
      key,
      addElements: addSchemaElements,
      newEnumVals: enumVals,
      newTitleVals: enumTitleVals,
      newDefaultVal: enumDefaultVal,
      addSelect,
      addCustom
    });
  }
};

async function discover_device(ledType, params) {

  const result = await requestLedDeviceDiscovery(ledType, params);

  let discoveryResult = {};
  if (result) {
    if (result.error) {
      throw (result.error);
    }
    discoveryResult = result.info;
  }
  else {
    discoveryResult = {
      devices: [],
      ledDeviceType: ledType
    }
  }
  return discoveryResult;
}

async function getProperties_device(ledType, key, params) {
  const disabled = $('#btn_submit_controller').is(':disabled');
  // Take care that connfig cannot be saved during background processing
  $('#btn_submit_controller').prop('disabled', true);

  //Create ledType cache entry
  if (!devicesProperties[ledType]) {
    devicesProperties[ledType] = {};
  }

  // get device's properties, if properties not available in chache
  if (!devicesProperties[ledType][key]) {
    const res = await requestLedDeviceProperties(ledType, params);
    if (res && !res.error) {
      const ledDeviceProperties = res.info.properties;

      if (jQuery.isEmptyObject(ledDeviceProperties)) {
        showNotification('warning', $.i18n('conf_leds_error_get_properties_text'), $.i18n('conf_leds_error_get_properties_title'));
        $('#btn_submit_controller').prop('disabled', true);
        $('#btn_test_controller').prop('disabled', true);
      }
      else {
        devicesProperties[ledType][key] = ledDeviceProperties;

        if (!globalThis.readOnlyMode) {
          $('#btn_submit_controller').prop('disabled', disabled);
        }
      }
    }
  }

  updateElements(ledType, key);
}

async function identify_device(type, params) {
  const disabled = $('#btn_submit_controller').is(':disabled');
  // Take care that connfig cannot be saved and identification cannot be retriggerred during background processing
  $('#btn_submit_controller').prop('disabled', true);
  $('#btn_test_controller').prop('disabled', true);

  await requestLedDeviceIdentification(type, params);

  $('#btn_test_controller').prop('disabled', false);
  if (!globalThis.readOnlyMode) {
    $('#btn_submit_controller').prop('disabled', disabled);
  }
}

function updateElements(ledType, key) {
  let canLayout = false;

  if (devicesProperties[ledType][key]) {
    let hardwareLedCount = 1;
    const ledProperties = devicesProperties[ledType][key];
    switch (ledType) {
      case "cololight":
        if (ledProperties) {
          hardwareLedCount = ledProperties.ledCount;
        }
        editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(hardwareLedCount);
        break;

      case "robobloq":
        if (editors["leddevice"].getEditor("root.specificOptions.output").getValue() !== key) {
          break;
        }
        if (ledProperties && ledProperties.ledCount > 0) {
          editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(ledProperties.ledCount);
          disableAutoResolvedGeneralOptions();
        }
        updateRobobloqDeviceInfo(ledProperties);
        break;

      case "wled":
        updateElementsWled(ledType, key);
        break;

      case "nanoleaf":
        if (ledProperties) {
          hardwareLedCount = ledProperties.ledCount;
          canLayout = true;
        }
        editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(hardwareLedCount);
        break;

      case "udpraw":
        if (ledProperties) {
          hardwareLedCount = editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").getValue();
          validateUdpRawLedCount(hardwareLedCount);
        }
        break;

      case "homeassistant":
        updateElementsHomeAssistant(ledType, key);
        hardwareLedCount = 1;
        editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(hardwareLedCount);
        break;

      case "atmo":
      case "karate":
        if (ledProperties?.ledCount) {
          if (ledProperties.ledCount.length > 0) {
            const configuredLedCount = globalThis.serverConfig.device.hardwareLedCount;
            showInputOptionForItem(editors["leddevice"], 'generalOptions', "hardwareLedCount", false);
            updateJsonEditorSelection(editors["leddevice"], 'root.generalOptions', {
              key: "hardwareLedCountList",
              addElements: { "title": "edt_dev_general_hardwareLedCount_title" },
              newEnumVals: ledProperties.ledCount.map(String),
              newTitleVals: [],
              newDefaultVal: configuredLedCount
            });
          }
        }
        break;

      case "razer":
        if (ledProperties) {
          editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(ledProperties.maxLedCount);
          $("#ip_ma_ledshoriz").val(ledProperties.maxColumn);
          $("#ip_ma_ledsvert").val(ledProperties.maxRow);
          $("#ip_ma_cabling").val("parallel");
          $("#ip_ma_direction").val("horizontal");
          $("#ip_ma_start").val("top-left");
          createMatrixLayout();
        }
        break;

      default:
    }
  }

  if (editors["leddevice"].validate().length) {
    $('#btn_layout_controller').prop('disabled', true);
    $('#btn_submit_controller').attr('disabled', true);
  }
  else {
    if (canLayout) {
      $("#btn_layout_controller").show();
      $('#btn_layout_controller').prop('disabled', false);
    } else {
      $('#btn_layout_controller').hide();
    }

    if (!globalThis.readOnlyMode) {
      $('#btn_submit_controller').attr('disabled', false);
    }
  }
}

function updateRobobloqDeviceInfo(deviceProperties) {
  if (!deviceProperties || jQuery.isEmptyObject(deviceProperties)) {
    $("#info_container_text").html(infoTextDefault);
    return;
  }

  const details = [];
  if (deviceProperties.physicalSize > 0) {
    details.push({
      label: $.i18n("conf_leds_device_info_screen_diagonal"),
      value: deviceProperties.physicalSize + "\u2033"
    });
  }

  if (deviceProperties.firmwareVersion) {
    details.push({
      label: $.i18n("conf_leds_device_info_firmware_version"),
      value: deviceProperties.firmwareVersion
    });
  }

  const infoContainer = $("#info_container_text").empty();
  if (details.length > 0) {
    const detailsList = $("<dl>").addClass("device-info-list").appendTo(infoContainer);
    for (const detail of details) {
      $("<dt>").text(detail.label + ":").appendTo(detailsList);
      $("<dd>").text(detail.value).appendTo(detailsList);
    }
  }

  infoContainer.append(infoTextDefault);
}

function showAllDeviceInputOptions(showForKey, state) {
  showInputOptionsForKey(editors["leddevice"], "generalOptions", showForKey, state);
  showInputOptionsForKey(editors["leddevice"], "specificOptions", showForKey, state);
}

function disableAutoResolvedGeneralOptions() {
  editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").disable();
  editors["leddevice"].getEditor("root.generalOptions.colorOrder").disable();
}

function validateWledSegmentConfig(streamSegmentId) {
  const overlapSegNames = [];
  if (streamSegmentId > -1) {
    if (!jQuery.isEmptyObject(devicesProperties)) {
      const host = getSpecificOptionValue("host");
      const ledProperties = devicesProperties['wled'][host];
      if (ledProperties?.state) {
        const segments = ledProperties.state.seg;
        const segmentConfig = segments.find(seg => seg.id == streamSegmentId);

        const overlappingSegments = segments.filter((seg) => {
          if (seg.id != streamSegmentId) {
            return !((segmentConfig.start >= seg.stop) || (segmentConfig.start < seg.start && segmentConfig.stop <= seg.start));
          }
        });

        if (overlappingSegments.length > 0) {
          for (const segment of overlappingSegments) {
            if (segment.n) {
              overlapSegNames.push(segment.n);
            } else {
              overlapSegNames.push("Segment " + segment.id);
            }
          }
        }
      }
    }
  }
  return overlapSegNames;
}

function validateWledLedCount(hardwareLedCount) {

  if (!jQuery.isEmptyObject(devicesProperties)) {
    const host = getSpecificOptionValue("host");
    const ledDeviceProperties = devicesProperties["wled"]?.[host] || {};

    if (ledDeviceProperties) {
      const streamProtocol = getSpecificOptionValue("streamProtocol");
      if (streamProtocol === "RAW") {
        if (ledDeviceProperties.maxLedCount) {
          const whiteAlgorithm = getSpecificOptionValue("whiteAlgorithm");
          let maxLedCount;
          if (whiteAlgorithm === "white_off") {
            maxLedCount = ledDeviceProperties.maxLedCount.rgb;
          } else {
            maxLedCount = ledDeviceProperties.maxLedCount.rgbw;
          }
          if (hardwareLedCount > maxLedCount) {
            showInfoDialog('warning', $.i18n("conf_leds_config_warning"), $.i18n('conf_leds_error_hwled_gt_maxled', hardwareLedCount, maxLedCount, maxLedCount));
            hardwareLedCount = maxLedCount;
            editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(hardwareLedCount);
            setSpecificOptionValue("streamProtocol", "RAW");
          }
        } else if (hardwareLedCount > maxLedCount) {
          //WLED is DDP ready
          const newStreamingProtocol = "DDP";
          showInfoDialog('warning', $.i18n("conf_leds_config_warning"), $.i18n('conf_leds_error_hwled_gt_maxled_protocol', hardwareLedCount, maxLedCount, newStreamingProtocol));
          setSpecificOptionValue("streamProtocol", newStreamingProtocol);
        }
      }
    }
  }
}

// The controller the output selects: "auto" opens the first usable one.
function selectedUsbRgbController() {
  const output = editors["leddevice"].getEditor("root.specificOptions.output")?.getValue();
  return usbRgbControllers.find(device => output === "auto" ? !device.error : device.path === output);
}

// Shows why discovered controllers cannot be used, such as missing access rights.
function showUsbRgbControllerErrors(controllers) {
  const errors = controllers.filter(device => device.error)
    .map(device => encodeHTML($.i18n('edt_dev_spec_usbrgb_controller_error', device.vendor, device.path, device.error)));
  if (errors.length > 0) {
    showInfoDialog('warning', $.i18n("conf_leds_config_warning"), errors.join("<br>") + "<br><br>" + $.i18n('edt_dev_spec_usbrgb_controller_access'));
  }
}

// Like every select of the editor the header select holds strings, the device expects an integer.
function selectedUsbRgbHeader() {
  return Number(editors["leddevice"].getEditor("root.specificOptions.header")?.getValue());
}

// Offers the headers of the selected controller, with their names and maximum LED counts.
function updateUsbRgbHeaders() {
  const headerEditor = editors["leddevice"].getEditor("root.specificOptions.header");
  const controller = selectedUsbRgbController();
  if (!headerEditor || !controller?.headers?.length) {
    return;
  }

  const numbers = controller.headers.map(header => header.number);
  const titles = controller.headers.map(header => $.i18n('edt_dev_spec_usbrgb_header_option', header.name, usbRgbMaxLeds(header) ?? header.maxLeds));
  let header = selectedUsbRgbHeader();
  if (!numbers.includes(header)) {
    // Only a configured header is worth a warning, not the default of a new device.
    if (window.serverConfig.device.type === "usbrgb") {
      showInfoDialog('warning', $.i18n("conf_leds_config_warning"),
        $.i18n('edt_dev_spec_usbrgb_header_unavailable', [controller.vendor, controller.board].filter(Boolean).join(" "), header, numbers[0]));
    }
    header = numbers[0];
  }

  updateJsonEditorSelection(editors["leddevice"], 'root.specificOptions', {
    key: 'header',
    addElements: {},
    newEnumVals: numbers.map(String),
    newTitleVals: titles,
    newDefaultVal: String(header),
    addSelect: false,
    addCustom: false
  });
}

// The most LEDs of the configured type on a header, undefined if the controller cannot drive them.
function usbRgbMaxLeds(header) {
  const whiteAlgorithm = editors["leddevice"].getEditor("root.specificOptions.whiteAlgorithm")?.getValue();
  return !whiteAlgorithm || whiteAlgorithm === "white_off" ? header.maxLeds : header.maxRgbwLeds;
}

function validateUsbRgbLedCount(hardwareLedCount) {
  const controller = selectedUsbRgbController();
  const header = controller?.headers?.find(candidate => candidate.number === selectedUsbRgbHeader());
  if (!header) {
    return;
  }
  const maxLedCount = usbRgbMaxLeds(header);
  if (maxLedCount === undefined) {
    // Setting the algorithm back runs this check again, for RGB LEDs.
    showInfoDialog('warning', $.i18n("conf_leds_config_warning"),
      $.i18n('edt_dev_spec_usbrgb_rgbw_unsupported', [controller.vendor, controller.board].filter(Boolean).join(" "), $.i18n('edt_dev_enum_white_off')));
    editors["leddevice"].getEditor("root.specificOptions.whiteAlgorithm").setValue("white_off");
    return;
  }
  if (hardwareLedCount > maxLedCount) {
    showInfoDialog('warning', $.i18n("conf_leds_config_warning"), $.i18n('conf_leds_error_hwled_gt_maxled', hardwareLedCount, maxLedCount, maxLedCount));
    editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(maxLedCount);
  }
}

function validateUdpRawLedCount(hardwareLedCount) {
  if (!jQuery.isEmptyObject(devicesProperties)) {
    const host = getSpecificOptionValue("host");
    const ledDeviceProperties = devicesProperties["udpraw"]?.[host] || {};

    if (ledDeviceProperties) {
      if (ledDeviceProperties.maxLedCount) {
        const whiteAlgorithm = getSpecificOptionValue("whiteAlgorithm");
        let maxLedCount;
        if (whiteAlgorithm === "white_off") {
          maxLedCount = ledDeviceProperties.maxLedCount.rgb;
        } else {
          maxLedCount = ledDeviceProperties.maxLedCount.rgbw;
        }
        if (hardwareLedCount > maxLedCount) {
          showInfoDialog('warning', $.i18n("conf_leds_config_warning"), $.i18n('conf_leds_error_hwled_gt_maxled', hardwareLedCount, maxLedCount, maxLedCount));
          hardwareLedCount = maxLedCount;
          editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(hardwareLedCount);
        }
      }
    }
  }
}

function updateElementsHomeAssistant(ledType, key) {

  // Get configured device's details
  const configuredDeviceType = globalThis.serverConfig.device.type;
  const configuredHost = globalThis.serverConfig.device.host;
  const host = getSpecificOptionValue("host");

  // New light selection list values
  const enumVals = [];
  const enumTitleVals = [];
  const enumDefaultVal = [];

  if (devicesProperties[ledType]?.[key]) {
    const ledDeviceProperties = devicesProperties[ledType][key];

    if (!jQuery.isEmptyObject(ledDeviceProperties)) {
      if (ledDeviceProperties?.lightEntities) {


        for (const light of ledDeviceProperties.lightEntities) {
          enumVals.push(light.entity_id);
          enumTitleVals.push(light.attributes.friendly_name);
        }

      }
    }
  }

  // Select configured device
  if (configuredDeviceType == ledType && configuredHost == host) {
    const configuredEntityIds = globalThis.serverConfig.device.entityIds;
    for (const light of configuredEntityIds) {
      if ($.inArray(enumVals, light) != -1) {
        enumVals.push(light);
      }
      enumDefaultVal.push(light);
    }
  }

  if (enumVals.length < 1) {
    enumVals.push("NONE");
    enumTitleVals.push($.i18n('edt_dev_spec_lights_discovered_none'));
  }
  else {
    $('#btn_wiz_holder').show();
  }


  let addSchemaElements = {
    "uniqueItems": true,
    "minItems": 1,
    "required": true
  };

  updateJsonEditorMultiSelection(editors["leddevice"], 'root.specificOptions', {
    key: 'entityIds',
    addElements: addSchemaElements,
    newEnumVals: enumVals,
    newTitleVals: enumTitleVals,
    newDefaultVal: enumDefaultVal
  });
}

function updateElementsWled(ledType, key) {

  // Get configured device's details
  const configuredDeviceType = globalThis.serverConfig.device.type;
  const configuredHost = globalThis.serverConfig.device.host;
  const host = getSpecificOptionValue("host");

  //New segment selection list values
  let enumSegSelectVals = [];
  let enumSegSelectTitleVals = [];
  let enumSegSelectDefaultVal = "";
  const defaultSegmentId = "-1";

  if (devicesProperties[ledType]?.[key]) {
    const ledDeviceProperties = devicesProperties[ledType][key];

    if (!jQuery.isEmptyObject(ledDeviceProperties)) {

      if (ledDeviceProperties.info) {
        if (!ledDeviceProperties.info.hasOwnProperty("liveseg") || ledDeviceProperties.info.liveseg < 0) {
          // "Use main segment only" is disabled
          enumSegSelectVals.push(defaultSegmentId);
          enumSegSelectTitleVals.push($.i18n('edt_dev_spec_segments_disabled_title'));
          enumSegSelectDefaultVal = defaultSegmentId;

        } else if (ledDeviceProperties.state) {
          //Prepare new segment selection list
          const segments = ledDeviceProperties.state.seg;
          for (const segment of segments) {
            enumSegSelectVals.push(segment.id.toString());
            if (segment.n) {
              enumSegSelectTitleVals.push(segment.n);
            } else {
              enumSegSelectTitleVals.push("Segment " + segment.id);
            }
          }
          const currentSegmentId = String(getSpecificOptionValue("segments.streamSegmentId", ""));
          enumSegSelectDefaultVal = currentSegmentId;
        }

        // Check if currently configured segment is available at WLED
        const configuredDeviceType = globalThis.serverConfig.device.type;
        const configuredHost = globalThis.serverConfig.device.host;

        const host = getSpecificOptionValue("host");
        if (configuredDeviceType == ledType && configuredHost == host) {
          const configuredStreamSegmentId = globalThis.serverConfig.device.segments.streamSegmentId.toString();
          const segmentIdFound = enumSegSelectVals.filter(segId => segId == configuredStreamSegmentId).length;
          if (!segmentIdFound) {
            showInfoDialog('warning', $.i18n("conf_leds_config_warning"), $.i18n('conf_leds_error_wled_segment_missing', configuredStreamSegmentId));
          }
        }
      }
    }
  } else {
    //If failed to get properties
    let hardwareLedCount;
    let segmentConfig = false;

    if (configuredDeviceType == ledType && configuredHost == host) {
      // Populate elements from existing configuration
      if (globalThis.serverConfig.device.segments) {
        segmentConfig = true;
      }
      hardwareLedCount = globalThis.serverConfig.device.hardwareLedCount;
    } else {
      // Populate elements with default values
      hardwareLedCount = 1;
    }

    if (segmentConfig && segmentConfig.streamSegmentId > defaultSegmentId) {
      const configuredstreamSegmentId = globalThis.serverConfig.device.segments.streamSegmentId.toString();
      enumSegSelectVals = [configuredstreamSegmentId];
      enumSegSelectTitleVals = ["Segment " + configuredstreamSegmentId];
      enumSegSelectDefaultVal = configuredstreamSegmentId;
    } else {
      enumSegSelectVals.push(defaultSegmentId);
      enumSegSelectTitleVals.push($.i18n('edt_dev_spec_segments_disabled_title'));
      enumSegSelectDefaultVal = defaultSegmentId;
    }
    editors["leddevice"].getEditor("root.generalOptions.hardwareLedCount").setValue(hardwareLedCount);
  }

  updateJsonEditorSelection(editors["leddevice"], 'root.specificOptions.segments', {
    key: 'segmentList',
    addElements: {},
    newEnumVals: enumSegSelectVals,
    newTitleVals: enumSegSelectTitleVals,
    newDefaultVal: enumSegSelectDefaultVal,
    addSelect: false,
    addCustom: false
  });

  //Show additional configuration options, if more than one segment is available
  let showAdditionalOptions = false;
  if (enumSegSelectVals.length > 1) {
    showAdditionalOptions = true;
  }
  showInputOptionForItem(editors["leddevice"], "root.specificOptions.segments", "switchOffOtherSegments", showAdditionalOptions);
}

function sortByPanelCoordinates(arr, topToBottom, leftToRight) {
  arr.sort((a, b) => {
    //Nanoleaf corodinates start at bottom left, therefore reverse topToBottom
    if (!topToBottom) {
      if (a.y === b.y) {
        if (leftToRight) {
          return a.x - b.x;
        } else {
          return b.x - a.x;
        }
      } else {
        return a.y - b.y;
      }
    }
    else if (a.y === b.y) {
      if (leftToRight) {
        return a.x - b.x;
      } else {
        return b.x - a.x;
      }
    } else {
      return b.y - a.y;
    }
  });
}
function rotateCoordinates(x, y, radians) {
  const rotatedX = x * Math.cos(radians) - y * Math.sin(radians);
  const rotatedY = x * Math.sin(radians) + y * Math.cos(radians);

  return { x: rotatedX, y: rotatedY };
}

function nanoleafGeneratelayout(panelLayout, panelOrderTopDown, panelOrderLeftRight) {

  // Dictionary for Nanoleaf shape types
  const shapeTypes = {
    0: { name: "LightsTriangle", led: true, sideLengthX: 150, sideLengthY: 150 },
    1: { name: "LightsRythm", led: false, sideLengthX: 0, sideLengthY: 0 },
    2: { name: "Square", led: true, sideLengthX: 100, sideLengthY: 100 },
    3: { name: "SquareControllerMaster", led: true, sideLengthX: 100, sideLengthY: 100 },
    4: { name: "SquareControllerPassive", led: true, sideLengthX: 100, sideLengthY: 100 },
    5: { name: "PowerSupply", led: true, sideLengthX: 100, sideLengthY: 100 },
    7: { name: "ShapesHexagon", led: true, sideLengthX: 67, sideLengthY: 67 },
    8: { name: "ShapesTriangle", led: true, sideLengthX: 134, sideLengthY: 134 },
    9: { name: "ShapesMiniTriangle", led: true, sideLengthX: 67, sideLengthY: 67 },
    12: { name: "ShapesController", led: false, sideLengthX: 0, sideLengthY: 0 },
    14: { name: "ElementsHexagon", led: true, sideLengthX: 134, sideLengthY: 134 },
    15: { name: "ElementsHexagonCorner", led: true, sideLengthX: 33.5, sideLengthY: 58 },
    16: { name: "LinesConnector", led: false, sideLengthX: 11, sideLengthY: 11 },
    17: { name: "LightLines", led: true, sideLengthX: 154, sideLengthY: 154 },
    18: { name: "LightLinesSingleZone", led: true, sideLengthX: 77, sideLengthY: 77 },
    19: { name: "ControllerCap", led: false, sideLengthX: 11, sideLengthY: 11 },
    20: { name: "PowerConnector", led: false, sideLengthX: 11, sideLengthY: 11 },
    29: { name: "4DLightstrip", led: true, sideLengthX: 50, sideLengthY: 50 },
    30: { name: "Skylight Panel", led: true, sideLengthX: 180, sideLengthY: 180 },
    31: { name: "SkylightControllerPrimary", led: true, sideLengthX: 180, sideLengthY: 180 },
    32: { name: "SkylightControllerPassive", led: true, sideLengthX: 180, sideLengthY: 180 },
    999: { name: "Unknown", led: true, sideLengthX: 100, sideLengthY: 100 }
  };

  const { globalOrientation, layout } = panelLayout;

  let degreesToRotate = 0;
  if (globalOrientation) {
    degreesToRotate = globalOrientation.value;
  }

  //Align rotation degree to 15 degree steps
  const degreeSteps = 15;
  let degreeRounded = ((Math.round(degreesToRotate / degreeSteps) * degreeSteps) + 360) % 360;

  //Nanoleaf orientation is counter-clockwise
  degreeRounded *= -1;

  // Convert degrees to radians
  const radians = (degreeRounded * Math.PI) / 180;

  //Reduce the capture area
  const areaSizeFactor = 0.5;

  const panelDataXY = [...layout.positionData];
  panelDataXY.forEach(panel => {

    if (shapeTypes[panel.shapeType] == undefined) {
      panel.shapeType = 999;
    }

    panel.shapeName = shapeTypes[panel.shapeType].name;
    panel.led = shapeTypes[panel.shapeType].led;
    panel.areaWidth = shapeTypes[panel.shapeType].sideLengthX * areaSizeFactor;
    panel.areaHeight = shapeTypes[panel.shapeType].sideLengthY * areaSizeFactor;

    if (radians !== 0) {
      const rotatedXY = rotateCoordinates(panel.x, panel.y, radians);
      panel.x = Math.round(rotatedXY.x);
      panel.y = Math.round(rotatedXY.y);
    }

    panel.maxX = panel.x + panel.areaWidth;
    panel.maxY = panel.y + panel.areaHeight;
  });

  let minX = panelDataXY[0].x;
  let maxX = panelDataXY[0].x;
  let minY = panelDataXY[0].y;
  let maxY = panelDataXY[0].y;
  panelDataXY.forEach(panel => {

    if (panel.maxX > maxX) {
      maxX = panel.maxX;
    }
    if (panel.x < minX) {
      minX = panel.x;
    }
    if (panel.maxY > maxY) {
      maxY = panel.maxY;
    }
    if (panel.y < minY) {
      minY = panel.y;
    }
  });

  const width = Math.abs(maxX - minX);
  const height = Math.abs(maxY - minY);
  const scaleX = 1 / width;
  const scaleY = 1 / height;

  let layoutObjects = [];
  let i = 0;

  sortByPanelCoordinates(panelDataXY, panelOrderTopDown, panelOrderLeftRight);
  panelDataXY.forEach(panel => {

    if (panel.led) {
      const layoutObject = {
        name: i + "-" + panel.panelId,
        hmin: Math.min(1, Math.max(0, (panel.x - minX) * scaleX)),
        hmax: Math.min(1, Math.max(0, (panel.x - minX + panel.areaWidth) * scaleX)),
        //Nanoleaf corodinates start at bottom left, therefore reverse vertical positioning
        vmax: (1 - Math.min(1, Math.max(0, (panel.y - minY) * scaleY))),
        vmin: (1 - Math.min(1, Math.max(0, (panel.y - minY + panel.areaHeight) * scaleY)))
      };
      layoutObjects.push(structuredClone(layoutObject));
      ++i;
    }
  });
  return layoutObjects;
}