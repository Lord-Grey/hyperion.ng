import { imageStream } from "./imageStream.js"; // adjust path to your project

const ledPreview = (() => {

  const STREAM_ID = "ledPreview";
  const RESIZE_DEBOUNCE_MS = 150;

  let configPanelType = "JSON";
  let imageCanvasNodeCtx = null;

  let isShowLEDNumbers = false;
  let isShowLivePreview = false;
  let isShowKeystoneCorrectionArea = false;

  let resizeTimer = null;

  // ---------------------------------------------------------------------------
  // Keystone state
  //
  // The preview does NOT know about the json-editor. It
  //   - receives the current corner positions (percent) via createLedPreview(..., { keystonePoints })
  //   - reports user drags via the handler set with setKeystoneChangeHandler()
  // The editor value stays the single source of truth.
  // ---------------------------------------------------------------------------

  const KEYSTONE_CORNERS = [
    { key: 'tl', id: 'top_left_point',     h: 'ptlh', v: 'ptlv', right: false, bottom: false, cursor: 'cursor_nwse' },
    { key: 'tr', id: 'top_right_point',    h: 'ptrh', v: 'ptrv', right: true,  bottom: false, cursor: 'cursor_nesw' },
    { key: 'br', id: 'bottom_right_point', h: 'pbrh', v: 'pbrv', right: true,  bottom: true,  cursor: 'cursor_nwse' },
    { key: 'bl', id: 'bottom_left_point',  h: 'pblh', v: 'pblv', right: false, bottom: true,  cursor: 'cursor_nesw' }
  ];

  const keystone = {
    points: null,        // { ptlh, ptlv, ptrh, ptrv, pbrh, pbrv, pblh, pblv } in percent
    handler: null,       // (cornerKey, {h, v}, {final}) => void
    built: null,         // { width, height } of the currently built area, or null
    corners: {},         // key -> { el, draggable, ax, ay }
    lines: [],           // LeaderLine instances
    draggingKey: null,   // corner currently dragged by the user
    pending: null,       // coalesced change waiting for the next frame
    raf: null
  };

  // ---------------------------------------------------------------------------
  // Canvas / live preview helpers
  // ---------------------------------------------------------------------------

  function clearCanvas() {
    if (!imageCanvasNodeCtx) return;
    const { width, height } = imageCanvasNodeCtx.canvas;
    imageCanvasNodeCtx.clearRect(0, 0, width, height);
  }

  // Called by imageStream for every incoming frame
  function onFrame(imageData) {
    if (!isShowLivePreview || !imageCanvasNodeCtx) return;

    const image = new Image();
    image.onload = function () {
      if (!isShowLivePreview || !imageCanvasNodeCtx) return;
      imageCanvasNodeCtx.drawImage(
        image, 0, 0,
        imageCanvasNodeCtx.canvas.width,
        imageCanvasNodeCtx.canvas.height
      );
    };
    image.src = imageData;
  }

  // ---------------------------------------------------------------------------
  // Keystone helpers
  // ---------------------------------------------------------------------------

  function clampPercent(value) {
    return Math.min(Math.max(Math.round(value), 0), 100);
  }

  function destroyKeystoneArea() {
    cancelAnimationFrame(keystone.raf);
    keystone.raf = null;
    keystone.pending = null;
    keystone.draggingKey = null;

    keystone.lines.forEach((line) => line.remove());
    keystone.lines = [];

    Object.values(keystone.corners).forEach((c) => c.draggable?.remove());
    keystone.corners = {};
    keystone.built = null;
  }

  // Coalesce drag moves to one notification per animation frame
  function scheduleKeystoneEmit(cornerKey, h, v) {
    const corner = KEYSTONE_CORNERS.find((c) => c.key === cornerKey);

    // Optimistic local update so a re-position never jumps back to stale values
    if (keystone.points) {
      keystone.points = { ...keystone.points, [corner.h]: h, [corner.v]: v };
    }

    keystone.pending = { cornerKey, h, v };
    if (keystone.raf) return;
    keystone.raf = requestAnimationFrame(() => {
      keystone.raf = null;
      flushKeystoneEmit(false);
    });
  }

  function flushKeystoneEmit(final) {
    const p = keystone.pending;
    keystone.pending = null;
    if (p && keystone.handler) {
      keystone.handler(p.cornerKey, { h: p.h, v: p.v }, { final });
    } else if (final && keystone.handler && keystone.draggingKey) {
      // Drag ended without further movement: still tell the owner it is over
      const c = KEYSTONE_CORNERS.find((k) => k.key === keystone.draggingKey);
      keystone.handler(c.key, { h: keystone.points?.[c.h], v: keystone.points?.[c.v] }, { final: true });
    }
  }

  // Place all (non-dragged) handles from keystone.points and refresh the lines
  function positionKeystonePoints() {
    if (!keystone.built || !keystone.points) return;

    const area = $('#keystone_correction_area');
    const offset = area.offset();
    const maxWidth = keystone.built.width;
    const maxHeight = keystone.built.height;

    KEYSTONE_CORNERS.forEach((c) => {
      if (c.key === keystone.draggingKey) return; // never fight the user's drag
      const entry = keystone.corners[c.key];
      if (!entry) return;
      entry.draggable.left = offset.left + maxWidth / 100 * keystone.points[c.h] - entry.ax;
      entry.draggable.top = offset.top + maxHeight / 100 * keystone.points[c.v] - entry.ay;
    });

    keystone.lines.forEach((line) => line.position());
  }

  function buildKeystoneArea(canvasWidth, canvasHeight) {
    destroyKeystoneArea();

    const area = $('#keystone_correction_area');

    // Corner size (min/max: 10px/18px)
    const size = Math.min(Math.max(canvasWidth / 100 * 2, 10), 18);
    const cornerSize = "width:" + size + "px; height:" + size + "px;";

    area.html(KEYSTONE_CORNERS.map((c) =>
      '<div id="' + c.id + '" class="keystone_correction_corners ' + c.cursor + '" style="' + cornerSize + '"></div>'
    ).join('')).css({ "width": canvasWidth, "height": canvasHeight });

    const maxWidth = area.innerWidth();
    const maxHeight = area.innerHeight();
    const offset = area.offset();

    // Deactivate build-in cursor
    PlainDraggable.draggableCursor = false;
    PlainDraggable.draggingCursor = false;

    KEYSTONE_CORNERS.forEach((c) => {
      const el = document.getElementById(c.id);
      const ow = $(el).outerWidth();
      const oh = $(el).outerHeight();

      // Point of the handle that represents the corner value:
      // left/top handles use size/2 from the left/top edge, right/bottom handles size/2 from the right/bottom edge
      const ax = c.right ? ow - size / 2 : size / 2;
      const ay = c.bottom ? oh - size / 2 : size / 2;

      const draggable = new PlainDraggable(el, {
        containment: {
          left: Number.parseInt(offset.left - ax),
          top: Number.parseInt(offset.top - ay),
          width: Number.parseInt(maxWidth + ow),
          height: Number.parseInt(maxHeight + oh)
        },
        onDragStart: function () {
          keystone.draggingKey = c.key;
        },
        onMove: function (newPosition) {
          // Ignore moves caused by programmatic positioning
          if (keystone.draggingKey !== c.key) return;

          const currentOffset = $('#keystone_correction_area').offset();
          const h = clampPercent((newPosition.left - currentOffset.left + ax) / maxWidth * 100);
          const v = clampPercent((newPosition.top - currentOffset.top + ay) / maxHeight * 100);

          keystone.lines.forEach((line) => line.position());
          scheduleKeystoneEmit(c.key, h, v);
        },
        onDragEnd: function () {
          cancelAnimationFrame(keystone.raf);
          keystone.raf = null;
          flushKeystoneEmit(true);

          // Release the drag after the owner has had the chance to clamp/apply the value,
          // then re-position everything from the (possibly corrected) values.
          setTimeout(() => {
            keystone.draggingKey = null;
            positionKeystonePoints();
          }, 0);
        }
      });

      keystone.corners[c.key] = { el, draggable, ax, ay };
    });

    keystone.built = { width: canvasWidth, height: canvasHeight };

    // Lines between consecutive corners (tl -> tr -> br -> bl -> tl)
    const lineColor = $(".keystone_correction_corners").css("border-color");
    keystone.lines = KEYSTONE_CORNERS.map((c, i) => {
      const next = KEYSTONE_CORNERS[(i + 1) % KEYSTONE_CORNERS.length];
      return new LeaderLine(
        LeaderLine.pointAnchor(keystone.corners[c.key].el, { x: '50%', y: '50%' }),
        LeaderLine.pointAnchor(keystone.corners[next.key].el, { x: '50%', y: '50%' }),
        { path: 'straight', size: 1, color: lineColor, endPlug: 'behind' }
      );
    });

    positionKeystonePoints();
  }

  function updateKeystoneCorrectionArea(canvasWidth, canvasHeight) {

    if (configPanelType == "classic" && isShowKeystoneCorrectionArea && keystone.points) {
      const preview = $('#leds_preview');
      const width = canvasWidth ?? preview.innerWidth();
      const height = canvasHeight ?? preview.innerHeight();
      if (!width || !height) {
        return;
      }

      const sizeChanged = !keystone.built
        || keystone.built.width !== width
        || keystone.built.height !== height;

      if (sizeChanged) {
        // First display or the preview was resized: (re)build
        buildKeystoneArea(width, height);
      } else {
        // Same geometry: keep the draggables alive (safe during a drag), only sync positions
        positionKeystonePoints();
      }
    } else {
      destroyKeystoneArea();
      $('#keystone_correction_area').html("").css({ "width": 0, "height": 0 });
    }
  }

  // ---------------------------------------------------------------------------
  // Main preview creation
  // ---------------------------------------------------------------------------

  /**
   * @param {Array} leds
   * @param {string} configPanel  "classic" | "JSON" | "matrix"
   * @param {{keystonePoints?: object}} [options]
   *        keystonePoints: { ptlh, ptlv, ptrh, ptrv, pbrh, pbrv, pblh, pblv } in percent (0..100)
   */
  function createLedPreview(leds, configPanel, options) {

    if (configPanel) {
      configPanelType = configPanel;
    }

    if (options?.keystonePoints) {
      keystone.points = { ...options.keystonePoints };
    }

    if (configPanelType == "classic") {
      $('#previewcreator').html($.i18n('conf_leds_layout_preview_originCL'));
      $('#leds_preview').css("padding-top", "56.25%");
    }
    else if (configPanelType == "JSON") {
      $('#previewcreator').html($.i18n('conf_leds_layout_preview_originJSON'));
      $('#leds_preview').css("padding-top", "56.25%");
    }
    else if (configPanelType == "matrix") {
      $('#previewcreator').html($.i18n('conf_leds_layout_preview_originMA'));
      $('#leds_preview').css("padding-top", "100%");
    }

    $('#previewledcount').html($.i18n('conf_leds_layout_preview_totalleds', leds.length));

    $('.st_helper').css("border", "8px solid grey");

    const canvas_height = $('#leds_preview').innerHeight();
    const canvas_width = $('#leds_preview').innerWidth();

    // Canvas: CSS size AND drawing buffer size (otherwise the 300x150 default gets scaled)
    const canvasEl = document.getElementById("image_preview");
    if (canvasEl.width !== canvas_width || canvasEl.height !== canvas_height) {
      canvasEl.width = canvas_width;   // note: resizing clears the canvas
      canvasEl.height = canvas_height;
    }
    $('#image_preview').css({ "width": canvas_width, "height": canvas_height });
    imageCanvasNodeCtx = canvasEl.getContext("2d");

    let leds_html = "";
    for (let idx = leds.length - 1; idx >= 0; idx--) {
      const led = leds[idx];
      const led_id = 'ledc_' + [idx];
      const bgcolor = "background-color:hsla(" + (idx * 360 / leds.length) + ",100%,50%,0.75);";
      const pos = "left:" + (led.hmin * canvas_width) + "px;" +
        "top:" + (led.vmin * canvas_height) + "px;" +
        "width:" + ((led.hmax - led.hmin) * (canvas_width - 1)) + "px;" +
        "height:" + ((led.vmax - led.vmin) * (canvas_height - 1)) + "px;";
      leds_html += '<div id="' + led_id + '" class="led" style="' + bgcolor + pos + '" title="' + idx + '"><span id="' + led_id + '_num" class="led_prev_num">' + ((led.name) ? led.name : idx) + '</span></div>';
    }

    $('#leds_preview').html(leds_html);
    $('#ledc_0').css({ "background-color": "black", "z-index": "12" });
    $('#ledc_1').css({ "background-color": "grey", "z-index": "11" });
    $('#ledc_2').css({ "background-color": "#A9A9A9", "z-index": "10" });

    if (isShowLEDNumbers) {
      $('.led_prev_num').css("display", "inline");
    }

    updateKeystoneCorrectionArea(canvas_width, canvas_height);

    // Re-create on window resize (debounced). Keystone points are kept in module state.
    $(globalThis).off("resize.createLedPreview");
    $(globalThis).on("resize.createLedPreview", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        createLedPreview(leds, configPanelType);
      }, RESIZE_DEBOUNCE_MS);
    });
  }

  // ---------------------------------------------------------------------------
  // Fullscreen toggle
  // ---------------------------------------------------------------------------

  $(document).off("mousedown.ledPreview", ".fullscreen-btn")
    .on("mousedown.ledPreview", ".fullscreen-btn", function (e) {
      e.preventDefault();
    });

  $(document).off("click.ledPreview", ".fullscreen-btn")
    .on("click.ledPreview", ".fullscreen-btn", function (e) {
      e.preventDefault();
      $(this).children('i')
        .toggleClass('fa-expand')
        .toggleClass('fa-compress');
      $('#layout_type').toggle();
      $('#layout_preview').toggleClass('col-lg-6 col-lg-12');
      globalThis.dispatchEvent(new Event('resize'));
    });

  // ---------------------------------------------------------------------------
  // Public toggles
  // ---------------------------------------------------------------------------

  function showLedsPreview(show) {
    isShowLEDNumbers = show;
    $('.led_prev_num').css("display", isShowLEDNumbers ? "inline" : "none");
  }

  function showLivePreview(show) {
    isShowLivePreview = show;
    if (show) {
      imageStream.subscribe(STREAM_ID, onFrame);
    } else {
      imageStream.unsubscribe(STREAM_ID);
      clearCanvas();
    }
  }

  function showKeystoneCorrectionArea(show) {
    isShowKeystoneCorrectionArea = show;
    updateKeystoneCorrectionArea();
  }

  // handler(cornerKey, { h, v }, { final }) with cornerKey in 'tl' | 'tr' | 'br' | 'bl'
  // h / v are integer percent values; final is true for the last call of a drag.
  function setKeystoneChangeHandler(handler) {
    keystone.handler = typeof handler === "function" ? handler : null;
  }

  function showCheckList() {
    const checklist = `
<ol class="list-group list-group-flush list-group-numbered text-start">
  <li class="list-group-item">${$.i18n('conf_leds_layout_checkp2')}</li>
  <li class="list-group-item">${$.i18n('conf_leds_layout_checkp1')}</li>
  <li class="list-group-item">${$.i18n('conf_leds_layout_checkp3')}</li>
  <li class="list-group-item">${$.i18n('conf_leds_layout_checkp4')}</li>
</ol>
`;
    showInfoDialog('checklist', "", checklist);
  }

  // Call when leaving the LED layout page so nothing is left running
  function destroy() {
    clearTimeout(resizeTimer);
    resizeTimer = null;
    $(globalThis).off("resize.createLedPreview");

    isShowLivePreview = false;
    imageStream.unsubscribe(STREAM_ID);
    clearCanvas();

    isShowKeystoneCorrectionArea = false;
    destroyKeystoneArea();
  }

  return {
    createLedPreview: function (leds, type, options) {
      createLedPreview(leds, type, options);
    },
    showLedsPreview: function (show) {
      showLedsPreview(show);
    },
    showLivePreview: function (show) {
      showLivePreview(show);
    },
    showKeystoneCorrectionArea: function (show) {
      showKeystoneCorrectionArea(show);
    },
    setKeystoneChangeHandler: function (handler) {
      setKeystoneChangeHandler(handler);
    },
    isKeystoneDragging: function () {
      return keystone.draggingKey !== null;
    },
    showCheckList: function () {
      showCheckList();
    },
    destroy: function () {
      destroy();
    }
  };

})();

export { ledPreview };