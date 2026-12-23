const DURATION_ENDLESS = -1;

let prevTag;

function removeOverlay() {
  $("#loading_overlay").removeClass("overlay");
}

function reload() {
  location.reload();
}

function storageComp() {
  return typeof (Storage) !== "undefined";
}

function getStorage(item) {
  if (storageComp()) {
    return localStorage.getItem(item);
  }
  return null;
}

function setStorage(item, value) {
  if (storageComp()) {
    localStorage.setItem(item, value);
  }
}

function removeStorage(item) {
  if (storageComp()) {
    localStorage.removeItem(item);
  }
}

function debugMessage(msg) {
  if (globalThis.debugMessagesActive) {
    console.log(msg);
  }
}

function validateDuration(d) {
  if (d === undefined || d <= 0) {
    return DURATION_ENDLESS;
  } else {
    return d * 1000;
  }
}

function getHashtag() {
  const lastHashtag = getStorage('lasthashtag');
  if (lastHashtag === null) {
    let tag = document.URL;
    const hashIndex = tag.indexOf("#");
    if (hashIndex === -1) {
      tag = ""; // No hashtag found
    } else {
      tag = tag.slice(hashIndex + 1);
    }

    if (tag === "" || tag === undefined || tag.startsWith("http")) {
      tag = "dashboard";
    }

    return tag;
  } else {
    return lastHashtag;
  }
}

function isInstanceRunning(instanceId) {
  return globalThis.serverInfo?.instance?.some(
    (instance) => instance.instance === Number(instanceId) && instance.running
  );
}

function isCurrentInstanceRunning() {
  return isInstanceRunning(globalThis.currentHyperionInstance);
}

function getFirstRunningInstance() {

  const runningInstance = globalThis.serverInfo?.instance?.find(
    (instance) => instance.running
  );

  return runningInstance ? runningInstance.instance : null; // Return instance number or null if none is running
}

function getFirstConfiguredInstance() {
  const configuredInstance = globalThis.serverInfo?.instance?.find(
    (instance) => instance.instance !== undefined
  );

  return configuredInstance ? configuredInstance.instance : null; // Return instance number or null if none exists
}
function getConfiguredInstances() {
  const instances = globalThis.serverInfo?.instance || [];
  const list = Array.isArray(instances) ? instances : Object.values(instances);
  return list
    .filter((inst) => inst.instance !== undefined)
    .map((inst) => inst.instance);
}

function doesInstanceExist(instanceId) {

  if (instanceId == null) {
    return false; // Return false if instanceId is null or undefined
  }

  return globalThis.serverInfo?.instance?.some(
    (instance) => instance.instance === Number(instanceId)
  ) || false; // Return false if serverInfo or instance is undefined
}

function getInstanceName(instanceId) {
  const instance = globalThis.serverInfo?.instance?.find(
    (instance) => instance.instance === Number(instanceId)
  );

  return instance?.friendly_name || "unknown";
}

function getCurrentInstanceName() {

  const instanceId = globalThis.currentHyperionInstance;
  return getInstanceName(instanceId);
}


function instanceSwitch(inst) {
  const instanceID = Number(inst);
  requestInstanceSwitch(instanceID);
  globalThis.currentHyperionInstance = instanceID;
  globalThis.currentHyperionInstanceName = getInstanceName(instanceID);
  setStorage('lastSelectedInstance', instanceID);

  $(globalThis.hyperion).trigger({ type: "instance-switched" });
}

function updateHyperionInstanceListing() {

  const data = globalThis.serverInfo.instance;
  if (data) {
    const instances = Object.values(data);
    // Sort instances by friendly_name (case-insensitive)
    instances.sort((a, b) => a.friendly_name.toLowerCase().localeCompare(b.friendly_name.toLowerCase()));

    const listingElement = document.getElementById('hyp_inst_listing');
    if (!listingElement) {
      return;
    }
    listingElement.innerHTML = "";

    instances.forEach((instance, index) => {
      const isRunningMarker = isInstanceRunning(instance.instance) ? "success" : "secondary";

      const itemElement = document.createElement('li');
      itemElement.id = `hyperioninstance_${instance.instance}`;

      const linkElement = document.createElement('a');
      linkElement.className = 'dropdown-item d-flex align-items-center gap-2';

      const badgeElement = document.createElement('span');
      badgeElement.className = `badge text-bg-${isRunningMarker}`;
      badgeElement.textContent = ' ';

      const nameElement = document.createElement('span');
      nameElement.textContent = instance.friendly_name;

      linkElement.appendChild(badgeElement);
      linkElement.appendChild(nameElement);
      itemElement.appendChild(linkElement);

      itemElement.addEventListener('click', () => {
        instanceSwitch(instance.instance);
      });

      listingElement.appendChild(itemElement);

      if (index < instances.length - 1) {
        const dividerListItem = document.createElement('li');
        const dividerElement = document.createElement('hr');
        dividerElement.className = 'dropdown-divider';
        dividerListItem.appendChild(dividerElement);
        listingElement.appendChild(dividerListItem);
      }
    });
  }
}

function updateUiOnInstance(inst) {
  const changed = globalThis.currentHyperionInstance !== inst;
  globalThis.currentHyperionInstance = inst;

  if (inst !== null) {
    globalThis.currentHyperionInstanceName = getInstanceName(inst);

    $("#active_instance_friendly_name").text(getInstanceName(inst));
    $('#btn_hypinstanceswitch').toggle(true);
    $('#active_instance_dropdown').prop('disabled', false);
    $('#active_instance_dropdown').css('cursor', 'pointer');
    $("#active_instance_dropdown").css("pointer-events", "auto");
  }

  if (globalThis.MenuController) {
    globalThis.MenuController.updateForInstance(inst);
  }

  if (changed) {
    $(globalThis.hyperion).trigger({ type: "instance-switched" });
  }
}

function resolveCurrentLanguage() {
  let langLocale = storedLang;
  if (!langLocale) {
    langLocale = navigator.language?.substring(0, 2) || 'en';
  }

  let langIdx = availLang.indexOf(langLocale);
  if (langIdx === -1) {
    langLocale = $.i18n().options.fallbackLocale.substring(0, 2);
    langIdx = availLang.indexOf(langLocale);
  }

  if (langIdx === -1) {
    langLocale = 'en';
    langIdx = availLang.indexOf(langLocale);
  }

  return { langLocale, langIdx };
}

function initLanguageSelection() {
  const { langIdx } = resolveCurrentLanguage();
  const currentLabel = document.getElementById('current_language_label');
  if (currentLabel && langIdx !== -1) {
    currentLabel.textContent = availLangText[langIdx];
  }
}

function loadContent(event, forceRefresh) {

  let tag;

  if (event === undefined) {
    tag = getHashtag();
  } else {
    tag = event.currentTarget.hash;
    tag = tag.substr(tag.indexOf("#") + 1);
    setStorage('lasthashtag', tag);
  }

  // Only load content if the tag is different or forced
  if (forceRefresh || prevTag !== tag) {
    prevTag = tag;

    $("#page-content").off().empty(); // Off all events and clear the content

    $("#page-content").load("/content/" + tag + ".html", function (response, status, xhr) {
      if (status === "error") {
        tag = 'dashboard';
        console.log("Could not find page:", prevTag, ", Redirecting to:", tag);
        setStorage('lasthashtag', tag);
        $("#page-content").html('<h3>' + encode_utf8(tag) + '<br/>' + $.i18n('info_404') + '</h3>');
        removeOverlay();
      } else {
        updateUiOnInstance(globalThis.currentHyperionInstance);
      }
    });
  }
}

function loadContentTo(containerId, fileName) {
  $(containerId).load("/content/" + fileName + ".html");
}

function toggleClass(obj, class1, class2) {
  if ($(obj).hasClass(class1)) {
    $(obj).removeClass(class1);
    $(obj).addClass(class2);
  }
  else {
    $(obj).removeClass(class2);
    $(obj).addClass(class1);
  }
}

function setClassByBool(obj, enable, class1, class2) {
  if (enable) {
    $(obj).removeClass(class1);
    $(obj).addClass(class2);
  }
  else {
    $(obj).removeClass(class2);
    $(obj).addClass(class1);
  }
}

function setupDialogContent(type, header, message) {
  const typeHandlers = {
    success: () => {
      $('#id_body').html('<i style="margin-bottom:20px" class="fa fa-check modal-icon-check">');
      if (header == "")
        $('#id_body').append('<h4 style="font-weight:bold;text-transform:uppercase;">' + $.i18n('infoDialog_general_success_title') + '</h4>');
      $('#id_footer').html('<button type="button" class="btn btn-success" data-bs-dismiss="modal">' + $.i18n('general_btn_ok') + '</button>');
    },
    warning: () => {
      $('#id_body').html('<i style="margin-bottom:20px" class="fa fa-warning modal-icon-warning">');
      if (header == "")
        $('#id_body').append('<h4 style="font-weight:bold;text-transform:uppercase;">' + $.i18n('infoDialog_general_warning_title') + '</h4>');
      $('#id_footer').html('<button type="button" class="btn btn-warning" data-bs-dismiss="modal">' + $.i18n('general_btn_ok') + '</button>');
    },
    error: () => {
      $('#id_body').html('<i style="margin-bottom:20px" class="fa fa-warning modal-icon-error"></i>');
      if (header == "") {
        $('#id_body').append('<h4 style="font-weight:bold;text-transform:uppercase;">' + $.i18n('infoDialog_general_error_title') + '</h4>');
      }
      $('#id_footer').html('<button type="button" class="btn btn-danger" data-bs-dismiss="modal">' + $.i18n('general_btn_ok') + '</button>');
    },
    select: () => {
      $('#id_body').html('<img style="margin-bottom:20px" id="id_logo" src="img/hyperion/logo_positiv.png" alt="Redefine ambient light!">');
      $('#id_footer').html('<button type="button" id="id_btn_saveset" class="btn btn-primary" data-bs-dismiss="modal"><i class="fa fa-fw fa-save"></i>' + $.i18n('general_btn_saveandreload') + '</button>');
      $('#id_footer').append('<button type="button" class="btn btn-danger" data-bs-dismiss="modal"><i class="fa fa-fw fa-close"></i>' + $.i18n('general_btn_cancel') + '</button>');
    },
    iswitch: () => {
      $('#id_body').html('<img style="margin-bottom:20px" id="id_logo" src="img/hyperion/logo_positiv.png" alt="Redefine ambient light!">');
      $('#id_footer').html('<button type="button" id="id_btn_saveset" class="btn btn-primary" data-bs-dismiss="modal"><i class="fa fa-fw fa-exchange"></i>' + $.i18n('general_btn_iswitch') + '</button>');
      $('#id_footer').append('<button type="button" class="btn btn-danger" data-bs-dismiss="modal"><i class="fa fa-fw fa-close"></i>' + $.i18n('general_btn_cancel') + '</button>');
    },
    uilock: () => {
      $('#id_body').html('<img id="id_logo" src="img/hyperion/logo_positiv.png" alt="Redefine ambient light!">');
      $('#id_footer').html('<b>' + $.i18n('InfoDialog_nowrite_foottext') + '</b>');
    },
    import: () => {
      $('#id_body').html('<i style="margin-bottom:20px" class="fa fa-warning modal-icon-warning"></i>');
      $('#id_footer').html('<button type="button" id="id_btn_import" class="btn btn-warning"><i class="fa fa-fw fa-save"></i>' + $.i18n('general_btn_saverestart') + '</button>');
      $('#id_footer').append('<button type="button" class="btn btn-danger" data-bs-dismiss="modal"><i class="fa fa-fw fa-close"></i>' + $.i18n('general_btn_cancel') + '</button>');
    },
    delInst: () => {
      $('#id_body').html('<i style="margin-bottom:20px" class="fa fa-remove modal-icon-warning">');
      $('#id_footer').html('<button type="button" id="id_btn_yes" class="btn btn-warning" data-bs-dismiss="modal"><i class="fa fa-fw fa-trash"></i>' + $.i18n('general_btn_yes') + '</button>');
      $('#id_footer').append('<button type="button" class="btn btn-danger" data-bs-dismiss="modal"><i class="fa fa-fw fa-close"></i>' + $.i18n('general_btn_cancel') + '</button>');
    },
    renInst: () => {
      $('#id_body_rename').html('<i style="margin-bottom:20px" class="fa fa-pencil modal-icon-edit"><br>');
      $('#id_body_rename').append('<h4>' + header + '</h4>');
      $('#id_body_rename').append('<input class="form-control" id="renInst_name" type="text" value="' + message + '">');
      $('#id_footer_rename').html('<button type="button" id="id_btn_ok" class="btn btn-success" data-bs-dismiss="modal" disabled><i class="fa fa-fw fa-save"></i>' + $.i18n('general_btn_ok') + '</button>');
      $('#id_footer_rename').append('<button type="button" class="btn btn-danger" data-bs-dismiss="modal"><i class="fa fa-fw fa-close"></i>' + $.i18n('general_btn_cancel') + '</button>');
    },
    changePassword: () => {
      const $body = $('#id_body_rename');
      const $form = $('<form>', { id: 'changePasswordForm' });

      $body.html(
        '<i class="fa fa-key modal-icon-edit mb-3 d-inline-block"></i>' +
        '<h4 class="mb-3">' + header + '</h4>'
      );

      $form.append(
        '<div class="row align-items-center mb-3">' +
        '<div class="col-md-4"><label for="username" class="col-form-label text-start d-block mb-0">' + $.i18n('infoDialog_username_text') + '</label></div>' +
        '<div class="col-md-8"><input class="form-control" id="username" type="text" value="Hyperion" disabled autocomplete="username"></div>' +
        '</div>' +
        '<div class="row align-items-center mb-3">' +
        '<div class="col-md-4"><label for="current-password" class="col-form-label text-start d-block mb-0">' + $.i18n('infoDialog_password_current_text') + '</label></div>' +
        '<div class="col-md-8"><input class="form-control" id="current-password" placeholder="Old" type="password" autocomplete="current-password"></div>' +
        '</div>' +
        '<div class="row align-items-center mb-3">' +
        '<div class="col-md-4"><label for="new-password" class="col-form-label text-start d-block mb-0">' + $.i18n('infoDialog_password_new_text') + '</label></div>' +
        '<div class="col-md-8"><input class="form-control" id="new-password" placeholder="New" type="password" autocomplete="new-password"></div>' +
        '</div>' +
        '<div class="alert alert-info mt-3 mb-0"><span>' + $.i18n('infoDialog_password_minimum_length') + '</span></div>'
      );

      $form.on('submit', (e) => {
        e.preventDefault();
      });

      $body.append($form);

      $('#id_footer_rename').html(
        '<button type="submit" form="changePasswordForm" id="id_btn_ok" class="btn btn-success" data-bs-dismiss="modal" disabled>' +
        '<i class="fa fa-fw fa-save me-1"></i>' + $.i18n('general_btn_ok') +
        '</button>' +
        '<button type="button" class="btn btn-danger" data-bs-dismiss="modal">' +
        '<i class="fa fa-fw fa-close me-1"></i>' + $.i18n('general_btn_cancel') +
        '</button>'
      );
    },
    checklist: () => {
      $('#id_body').html('<img style="margin-bottom:20px" id="id_logo" src="img/hyperion/logo_positiv.png" alt="Redefine ambient light!">');
      $('#id_body').append('<h4 style="font-weight:bold;text-transform:uppercase;">' + $.i18n('infoDialog_checklist_title') + '</h4>');
      $('#id_body').append(header);
      $('#id_footer').html('<button type="button" class="btn btn-primary" data-bs-dismiss="modal">' + $.i18n('general_btn_ok') + '</button>');
    },
    newToken: () => {
      $('#id_body').html('<img style="margin-bottom:20px" id="id_logo" src="img/hyperion/logo_positiv.png" alt="Redefine ambient light!">');
      $('#id_footer').html('<button type="button" class="btn btn-primary" data-bs-dismiss="modal">' + $.i18n('general_btn_ok') + '</button>');
    },
    grantToken: () => {
      $('#id_body').html('<img style="margin-bottom:20px" id="id_logo" src="img/hyperion/logo_positiv.png" alt="Redefine ambient light!">');
      $('#id_footer').html('<button type="button" class="btn btn-primary" data-bs-dismiss="modal" id="tok_grant_acc">' + $.i18n('general_btn_grantAccess') + '</button>');
      $('#id_footer').append('<button type="button" class="btn btn-danger" data-bs-dismiss="modal" id="tok_deny_acc">' + $.i18n('general_btn_denyAccess') + '</button>');
    }
  };

  if (typeHandlers[type]) {
    typeHandlers[type]();
  }
}

function appendDialogContent(type, header, message, details) {
  if (type != "renInst" && type != "changePassword") {
    $('#id_body').append('<h4 style="font-weight:bold;text-transform:uppercase;">' + header + '</h4>');
    $('#id_body').append(message);
  }

  if (type == "select" || type == "iswitch") {
    $('#id_body').append('<select id="id_select" class="form-select" style="margin-top:10px;width:auto;"></select>');
  }

  if (Array.isArray(details) && details.length > 0) {
    const detailsContent = $('<div></div>').css({
      'text-align': 'left',
      'white-space': 'pre-wrap',
      'word-wrap': 'break-word',
      'margin-top': '15px'
    });
    detailsContent.append('<hr>');
    details.forEach((desc, index) => {
      detailsContent.append(document.createTextNode(`${index + 1}. ${desc}\n`));
    });
    $('#id_body').append(detailsContent);
  }
}

//****************************
// Common modal handling (Bootstrap 5)
//
// Use showModal()/hideModal() for every modal instead of creating bootstrap.Modal instances or calling the
// Bootstrap 4 style $(...).modal({ show: true }) in each place. They take care of:
//  - a single Bootstrap instance per modal element (no duplicated instances / event listeners)
//  - show requests made while the modal is still fading out (Bootstrap silently ignores those)
//  - moving the focus out of the modal before Bootstrap marks it aria-hidden, and giving it back afterwards
//    ("Blocked aria-hidden on an element because its descendant retained focus")
// showActionDialog() builds a dialog with custom buttons on top of this, in the common #modal_dialog.
//****************************
const modalStates = new WeakMap();

function getModalElement(target) {
  if (target instanceof Element) {
    return target;
  }
  if (target?.jquery) {
    return target[0] ?? null;
  }
  return typeof target === "string" ? document.querySelector(target) : null;
}

// Attach the focus handling once per modal element and keep track of its state
function trackModal(element) {
  let info = modalStates.get(element);
  if (info) {
    return info;
  }

  info = { state: "hidden", returnFocus: null };
  modalStates.set(element, info);

  element.addEventListener("show.bs.modal", () => { info.state = "showing"; });
  element.addEventListener("shown.bs.modal", () => { info.state = "shown"; });

  element.addEventListener("hide.bs.modal", () => {
    info.state = "hiding";
    // Bootstrap sets aria-hidden on the modal once it is hidden. A button inside that still has the focus
    // (e.g. the one that was just clicked) would make the browser block that. Release the focus first.
    if (element.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  });

  element.addEventListener("hidden.bs.modal", () => {
    info.state = "hidden";
    const returnTo = info.returnFocus;
    info.returnFocus = null;
    if (returnTo?.isConnected && !returnTo.disabled) {
      returnTo.focus({ preventScroll: true });
    }
  });

  return info;
}

/**
 * Show a modal.
 * @param {string|Element|jQuery} target  selector, element or jQuery object of the modal
 * @param {Object} [options]              bootstrap.Modal options, default: { backdrop: "static", keyboard: false }
 * @returns {Promise<bootstrap.Modal|null>} resolves once the modal is shown (null if the element does not exist)
 */
function showModal(target, options = {}) {
  const element = getModalElement(target);
  if (!element) {
    return Promise.resolve(null);
  }

  const info = trackModal(element);
  const modal = bootstrap.Modal.getOrCreateInstance(element, { backdrop: "static", keyboard: false, ...options });

  return new Promise((resolve) => {
    const open = () => {
      const active = document.activeElement;
      info.returnFocus = (active && active !== document.body && !element.contains(active)) ? active : null;
      element.addEventListener("shown.bs.modal", () => resolve(modal), { once: true });
      modal.show();
    };

    if (info.state === "hiding") {
      // Bootstrap ignores show() while the modal is fading out: wait until it is gone
      element.addEventListener("hidden.bs.modal", open, { once: true });
    } else if (info.state === "showing" || info.state === "shown") {
      resolve(modal); // already open (its content may just have been replaced)
    } else {
      open();
    }
  });
}

/**
 * Hide a modal.
 * @returns {Promise<void>} resolves once the modal is hidden
 */
function hideModal(target) {
  const element = getModalElement(target);
  const modal = element ? bootstrap.Modal.getInstance(element) : null;
  if (!element || !modal) {
    return Promise.resolve();
  }

  const info = trackModal(element);
  if (info.state === "hidden") {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    element.addEventListener("hidden.bs.modal", () => resolve(), { once: true });
    if (info.state !== "hiding") {
      modal.hide();
    }
  });
}

/**
 * Show a dialog with custom buttons in the common #modal_dialog.
 * Markup and button handlers are created here, so callers neither copy HTML nor bind handlers by hand.
 *
 * @param {Object} config
 * @param {"success"|"warning"|"error"} [config.type="warning"]  selects the icon
 * @param {string}   [config.title]     heading (text or HTML)
 * @param {string[]} [config.messages]  further content below the heading (text or HTML, e.g. "<hr>")
 * @param {Object[]} [config.buttons]   { id, label, cls = "btn-secondary", icon, iconAfter, dismiss = true, onClick }
 * @returns {Promise<bootstrap.Modal|null>} resolves once the dialog is shown
 */
function showActionDialog({ type = "warning", title = "", messages = [], buttons = [] } = {}) {
  const icons = {
    success: "fa-check modal-icon-check",
    warning: "fa-warning modal-icon-warning",
    error: "fa-warning modal-icon-error"
  };

  const body = $("#id_body").empty();
  body.append($('<i style="margin-bottom:20px"></i>').addClass("fa " + (icons[type] ?? icons.warning)));
  if (title) {
    body.append($('<h4 style="font-weight:bold;text-transform:uppercase;"></h4>').html(title));
  }
  messages.forEach((message) => body.append(message));

  const footer = $("#id_footer").empty();
  buttons.forEach(({ id, label = "", cls = "btn-secondary", icon, iconAfter, dismiss = true, onClick }) => {
    const button = $('<button type="button" class="btn"></button>').addClass(cls);
    if (id) {
      button.attr("id", id);
    }
    if (dismiss) {
      button.attr("data-bs-dismiss", "modal");
    }
    if (icon) {
      button.append($('<i class="fa fa-fw"></i>').addClass(icon));
    }
    button.append(document.createTextNode(label));
    if (iconAfter) {
      button.append($('<i class="fa fa-fw" style="margin-left:4px;"></i>').addClass(iconAfter));
    }
    if (typeof onClick === "function") {
      button.on("click", onClick);
    }
    footer.append(button);
  });

  return showModal("#modal_dialog");
}

function showInfoDialog(type, header = "", message = "", details = []) {
  setupDialogContent(type, header, message);
  appendDialogContent(type, header, message, details);

  if (getStorage("darkMode") == "on")
    $('#id_logo').attr("src", 'img/hyperion/logo_negativ.png');

  const modalSelector = type == "renInst" || type == "changePassword" ? "#modal_dialog_rename" : "#modal_dialog";
  return showModal(modalSelector);
}

function createHintH(type, text, container) {
  type = String(type);

  let tclass;
  if (type == "intro") {
    tclass = "intro-header";
  }

  // Prepend the formatted hint to the container
  $('#' + container).prepend(`
            <div class="${tclass}" style="margin-top:0px">
      <h4 style="font-size:16px">${text}</h4>
    </div>`);
}

function createHint(type, text, container, buttonid) {
  let fe = '';
  let tclass = '';
  let buttonHtml = '';

  // Set up icon HTML and hint class based on type
  switch (type) {
    case 'intro':
      tclass = 'intro-hint';
      break;
    case 'info':
      fe = `
        <div style="font-size:25px;text-align:center">
          <i class="fa fa-info"></i>
        </div>
        <div style="text-align:center;font-size:13px">Information</div>`;
      tclass = 'info-hint';
      break;
    case 'wizard':
      fe = `
        <div style="font-size:25px;text-align:center">
          <i class="fa fa-magic"></i>
        </div>
        <div style="text-align:center;font-size:13px">Information</div>`;
      tclass = 'wizard-hint';
      break;
    case 'warning':
      fe = `
        <div style="font-size:25px;text-align:center">
          <i class="fa fa-info"></i>
        </div>
        <div style="text-align:center;font-size:13px">Information</div>`;
      tclass = 'warning-hint';
      break;
    default:
      tclass = 'info-hint'; // Default to info-hint if no match
  }

  // Create button HTML if buttonid is provided
  if (buttonid) {
    buttonHtml = `
      <p>
        <button id="${buttonid}" class="btn btn-wizard" style="margin-top:15px;">
          ${text}
        </button>
      </p>`;
  }

  // Add hint to the container based on type
  switch (type) {
    case 'intro':
      $('#' + container).prepend(`
        <div class="alert intro-hint" style="margin-top:0px">
          <h4>${$.i18n("conf_helptable_expl")}</h4>
          ${text}
        </div>`);
      break;
    case 'wizard':
      $('#' + container).prepend(`
        <div class="alert wizard-hint" style="margin-top:0px">
          <h4>${$.i18n("wiz_wizavail")}</h4>
          ${$.i18n('wiz_guideyou', text)}
          ${buttonHtml}
        </div>`);
      break;
    default:
      createTable('', 'htb', container, true, tclass);
      $('#' + container + ' .htb').append(createTableRow([fe, text], false, true));
  }
}


function createEffHint(title, text) {
  return `
    <div class="alert alert-primary" style="margin-top:0px">
      <h4>${title}</h4>
      ${text}
    </div>
  `;
}

function valValue(id, value, min, max) {
  // Default max to 999999 if it's undefined or an empty string
  max = (max === undefined || max === "") ? 999999 : Number(max);

  const numericValue = Number(value);
  const numericMin = Number(min);

  if (numericValue > max) {
    $('#' + id).val(max);
    showInfoDialog("warning", "", $.i18n('edt_msg_error_maximum_incl', max));
    return max;
  }

  if (numericValue < numericMin) {
    $('#' + id).val(numericMin);
    showInfoDialog("warning", "", $.i18n('edt_msg_error_minimum_incl', numericMin));
    return numericMin;
  }

  return numericValue;
}

function readImg(input, callback) {
  const file = input.files?.[0];

  if (file) {
    const reader = new FileReader();
    reader.fileName = file.name;

    // Handle file load
    reader.onload = (e) => {
      callback(e.target.result, e.target.fileName);
    };

    reader.readAsDataURL(file);
  }
}


function isJsonString(str) {
  try {
    JSON.parse(str);
  }
  catch (e) {
    return e;
  }
  return "";
}

// Build a link with localization
function buildWL(link, linkt, cl) {
  const baseLink = "https://docs.hyperion-project.org/";
  const lang = (storedLang === "de" || navigator.locale === "de") ? "de/" : "";

  if (cl) {
    linkt = $.i18n(linkt);
    return `<div class="alert alert-primary"><h4>${linkt}</h4>${$.i18n('general_wiki_moreto', linkt)}: <a href="${baseLink}${lang}${link}" target="_blank">${linkt}</a></div>`;
  } else {
    return `: <a href="${baseLink}${lang}${link}" target="_blank">${linkt}</a>`;
  }
}

// Convert RGB values to Hex color
function rgbToHex(rgb) {
  if (rgb.length === 3) {
    return `#${("0" + Number.parseInt(rgb[0], 10).toString(16)).slice(-2)}${("0" + Number.parseInt(rgb[1], 10).toString(16)).slice(-2)}${("0" + Number.parseInt(rgb[2], 10).toString(16)).slice(-2)}`;
  } else {
    debugMessage('rgbToHex: Given rgb is no array or has wrong length');
  }
}

// Convert Hex color to RGB
function hexToRgb(hex) {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result ? {
    r: Number.parseInt(result[1], 16),
    g: Number.parseInt(result[2], 16),
    b: Number.parseInt(result[3], 16)
  } : { r: 0, g: 0, b: 0 };
}


/*
  Show a notification
  @param type     Valid types are "info","success","warning","danger"
  @param message  The message to show
  @param title     A title (optional)
  @param addhtml   Add custom html to the notification end
 */
function showNotification(type, message, title = "", addhtml = "") {
  if (title === "") {
    switch (type) {
      case "info":
        title = $.i18n('infoDialog_general_info_title');
        break;
      case "success":
        title = $.i18n('infoDialog_general_success_title');
        break;
      case "warning":
        title = $.i18n('infoDialog_general_warning_title');
        break;
      case "danger":
        title = $.i18n('infoDialog_general_error_title');
        break;
    }
  }

  let container = document.getElementById('toast-notification-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-notification-container';
    container.className = 'toast-container position-fixed top-0 start-50 translate-middle-x p-3';
    container.style.zIndex = '1090';
    document.body.appendChild(container);
  }

  const typeIcons = {
    info: 'fa-info-circle',
    success: 'fa-check-circle',
    warning: 'fa-exclamation-triangle',
    danger: 'fa-exclamation-circle'
  };
  const iconClass = typeIcons[type] || typeIcons.info;

  const toastEl = document.createElement('div');
  toastEl.className = `toast text-${type}-emphasis border border-${type}-subtle mb-2`;
  toastEl.setAttribute('role', 'alert');
  toastEl.setAttribute('aria-live', 'assertive');
  toastEl.setAttribute('aria-atomic', 'true');

  toastEl.innerHTML = `
    <div class="toast-header bg-${type}-subtle text-${type}-emphasis border-bottom border-${type}-subtle">
      <i class="fa ${iconClass} me-2" aria-hidden="true"></i>
      <strong class="me-auto">${title}</strong>
      <button type="button" class="btn-close" data-bs-dismiss="toast" aria-label="Close"></button>
    </div>
    <div class="toast-body">
      <div>${message}</div>
      ${addhtml}
    </div>
  `;

  container.appendChild(toastEl);

  const toast = new bootstrap.Toast(toastEl, { autohide: true, delay: 5000 });
  toastEl.addEventListener('hidden.bs.toast', () => {
    toast.dispose();
    toastEl.remove();
  });
  toast.show();
}

function applyTableColumnWidths(table, columnWidths = []) {
  if (!table || !Array.isArray(columnWidths) || columnWidths.length === 0) {
    return;
  }

  const colgroup = document.createElement('colgroup');

  for (const width of columnWidths) {
    const col = document.createElement('col');

    if (typeof width === 'string' && width.trim()) {
      col.style.width = width.trim();
    } else if (Number.isFinite(width)) {
      col.style.width = `${width}%`;
    }

    colgroup.appendChild(col);
  }

  const existingColgroup = table.querySelector('colgroup');
  if (existingColgroup) {
    existingColgroup.remove();
  }

  table.insertBefore(colgroup, table.firstChild);
}

// Create a Bootstrap table with optional column widths.
// @param {string} hid - Class name for thead
// @param {string} bid - Class name for tbody
// @param {string} cont - Container ID to append the table
// @param {object} options - Additional table options
// @param {boolean} options.borderless - If true, add table-borderless class
// @param {string|string[]} options.tableClasses - Additional class(es) for table
// @param {Array<string|number>} options.columnWidths - Optional widths (e.g. ['25%','50%',10,'15%'])
function createBootstrapTable(hid, bid, cont, options = {}) {
  const {
    borderless = false,
    tableClasses = [],
    columnWidths = []
  } = options;

  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const tbody = document.createElement('tbody');

  table.className = "table";

  if (borderless) {
    table.classList.add("table-borderless");
  }

  const normalizedClasses = Array.isArray(tableClasses) ? tableClasses : [tableClasses];
  for (const cssClass of normalizedClasses) {
    if (typeof cssClass === 'string' && cssClass.trim()) {
      table.classList.add(cssClass.trim());
    }
  }

  table.style.marginBottom = "0px";

  if (hid !== "") {
    thead.className = hid;
  }
  tbody.className = bid;

  if (hid !== "") {
    table.appendChild(thead);
  }
  table.appendChild(tbody);
  applyTableColumnWidths(table, columnWidths);

  $(`#${cont}`).append(table);

  return table;
}

// Function to create a table with thead and tbody elements
// Backward-compatible wrapper around createBootstrapTable.
// @param {string} hid - Class name for thead
// @param {string} bid - Class name for tbody
// @param {string} cont - Container ID to append the table
// @param {boolean} bless - If true, the table is borderless
// @param {string} tclass - Additional class for the table (optional)
function createTable(hid, bid, cont, bless, tclass) {
  const tableClasses = tclass ? [tclass] : [];
  return createBootstrapTable(hid, bid, cont, {
    borderless: Boolean(bless),
    tableClasses
  });
}

// Creates a table row <tr>
// @param array list :innerHTML content for <td>/<th>
// @param bool head  :if null or false it's body
// @param bool align :if null or false no alignment
//
// @return : <tr> with <td> or <th> as child(s)
function createTableRow(list, head, align) {
  return createBootstrapTableRow(list, {
    isHeader: head === true,
    alignMiddle: Boolean(align)
  });
}

function applyTableCellClasses(cell, classes) {
  if (typeof classes === 'string' && classes.trim()) {
    cell.classList.add(...classes.trim().split(/\s+/));
    return;
  }

  if (!Array.isArray(classes)) {
    return;
  }

  for (const cssClass of classes) {
    if (typeof cssClass === 'string' && cssClass.trim()) {
      cell.classList.add(cssClass.trim());
    }
  }
}

function applyTableCellAttributes(cell, attributes) {
  if (!attributes || typeof attributes !== 'object') {
    return;
  }

  for (const [key, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== null) {
      cell.setAttribute(key, String(value));
    }
  }
}

function applyTableCellStyles(cell, styles) {
  if (!styles || typeof styles !== 'object') {
    return;
  }

  for (const [prop, value] of Object.entries(styles)) {
    if (value !== undefined && value !== null) {
      cell.style[prop] = String(value);
    }
  }
}

function setTableCellContent(cell, element) {
  if (element instanceof Node) {
    cell.appendChild(element);
    return;
  }

  const purifyConfig = {
    ADD_TAGS: ['button'],
    ADD_ATTR: ['onclick']
  };
  cell.innerHTML = DOMPurify.sanitize(String(element), purifyConfig);
}

function createBootstrapTableCell(element, isHeader, alignMiddle, classes, attributes, styles) {
  const cell = isHeader ? document.createElement('th') : document.createElement('td');

  if (alignMiddle) {
    cell.style.verticalAlign = 'middle';
  }

  applyTableCellClasses(cell, classes);
  applyTableCellAttributes(cell, attributes);
  applyTableCellStyles(cell, styles);
  setTableCellContent(cell, element);

  return cell;
}

// Create a Bootstrap-friendly table row with optional per-column customization.
// @param {Array<Node|string|number>} cells - Content for table cells.
// @param {object} options - Row/cell options.
// @param {boolean} options.isHeader - If true, creates <th> cells.
// @param {boolean} options.alignMiddle - If true, applies vertical-align: middle.
// @param {Array<string|string[]>} options.columnClasses - Optional classes per column.
// @param {Array<object>} options.columnAttributes - Optional attributes per column.
// @param {Array<object>} options.columnStyles - Optional style object per column.
// @returns {HTMLTableRowElement}
function createBootstrapTableRow(cells, options = {}) {
  const {
    isHeader = false,
    alignMiddle = false,
    columnClasses = [],
    columnAttributes = [],
    columnStyles = []
  } = options;

  const row = document.createElement('tr');

  for (let index = 0; index < cells.length; index += 1) {
    const cell = createBootstrapTableCell(
      cells[index],
      isHeader,
      alignMiddle,
      columnClasses[index],
      columnAttributes[index],
      columnStyles[index]
    );
    row.appendChild(cell);
  }

  return row;
}

function createRow(id) {
  let el = document.createElement('div');
  el.className = "row gy-2";
  el.setAttribute('id', id);
  return el;
}

function createOptPanel(phicon, phead, bodyid, footerid, css, panelId, type = '', containerClass = '') {
  phead = '<i class="fa ' + phicon + ' fa-fw"></i>' + phead;

  let pfooter = document.createElement('button');
  pfooter.className = "btn btn-primary";
  pfooter.setAttribute("id", footerid);
  pfooter.innerHTML = '<i class="fa fa-fw fa-save"></i>' + $.i18n('general_button_savesettings');

  return createPanel(phead, "", pfooter, bodyid, css, panelId, type, containerClass);
}

function compareValues(varA, varB) {
  if (varA > varB) {
    return 1;
  } else if (varA < varB) {
    return -1;
  }
  return 0;
}

function compareTwoValues(key1, key2, order = 'asc') {
  return function innerSort(a, b) {
    if (!a.hasOwnProperty(key1) || !b.hasOwnProperty(key1)) {
      // property key1 doesn't exist on either object
      return 0;
    }

    const varA1 = (typeof a[key1] === 'string')
      ? a[key1].toUpperCase() : a[key1];
    const varB1 = (typeof b[key1] === 'string')
      ? b[key1].toUpperCase() : b[key1];

    let comparison = compareValues(varA1, varB1);

    if (comparison === 0) {
      if (!a.hasOwnProperty(key2) || !b.hasOwnProperty(key2)) {
        // property key2 doesn't exist on either object
        return 0;
      }

      const varA2 = (typeof a[key2] === 'string')
        ? a[key2].toUpperCase() : a[key2];
      const varB2 = (typeof b[key1] === 'string')
        ? b[key2].toUpperCase() : b[key2];

      comparison = compareValues(varA2, varB2);
    }

    return (order === 'desc') ? (comparison * -1) : comparison;
  };
}

function sortProperties(list) {
  // Assign the key as a property for each item in the list
  for (const key in list) {
    if (Object.hasOwn(list, key)) {
      list[key].key = key;
    }
  }

  // Convert the object to an array
  const mappedList = $.map(list, function (value) {
    return [value];
  });

  // Sort the array based on the propertyOrder
  return mappedList.sort((a, b) => a.propertyOrder - b.propertyOrder);
}

function shouldSkipItem(item) {
  if ("options" in item && "hidden" in item.options && item.options.hidden) {
    return true;
  }

  if ("access" in item && ((item.access === "advanced" && storedAccess === "default") || (item.access === "expert" && storedAccess !== "expert"))) {
    return true;
  }

  return false;
}

function addItemRowToTable(item, tbody) {
  const text = item.title?.replace('title', 'expl');
  if (text) {
    tbody.appendChild(createTableRow([$.i18n(item.title), $.i18n(text)], false, false));
  }
}

function addSubItemsToTable(item, tbody) {
  if (item.items?.properties) {
    const ilist = sortProperties(item.items.properties);
    for (const ikey in ilist) {
      if (shouldSkipItem(ilist[ikey])) {
        continue;
      }

      addItemRowToTable(ilist[ikey], tbody);
    }
  }
}

function createHelpTable(list, phead, panelId) {
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const tbody = document.createElement('tbody');

  list = sortProperties(list);

  // Update the heading with an icon and the translation
  phead = '<i class="fa fa-fw fa-info-circle"></i>' + phead + ' ' + $.i18n("conf_helptable_expl");

  table.className = 'table table-hover table-borderless';

  // Create the table header
  thead.appendChild(createTableRow([$.i18n('conf_helptable_option'), $.i18n('conf_helptable_expl')], true, false));

  // Iterate over the list and populate the table
  for (const key in list) {
    if (list[key].access === 'system') {
      continue;
    }

    if (shouldSkipItem(list[key])) {
      continue;
    }

    addItemRowToTable(list[key], tbody);
    addSubItemsToTable(list[key], tbody);
  }

  table.appendChild(thead);
  table.appendChild(tbody);

  return createPanel(phead, table, undefined, undefined, undefined, panelId, undefined);
}

function createPanelInternal(options) {
  const {
    head,
    body,
    footer,
    bodyid,
    css,
    panelId,
    type = '',
    containerClass = ''
  } = options;

  const cont = document.createElement('div');
  const card = document.createElement('div');
  const cardHeader = document.createElement('div');
  const cardBody = document.createElement('div');
  const cardFooter = document.createElement('div');

  if (containerClass) {
    cont.className = containerClass;
  }

  // Only add `type` if provided (avoids trailing whitespace)
  card.className = type ? `card ${type}` : 'card';
  if (panelId) {
    card.setAttribute('id', panelId);
  }

  cardHeader.className = css ? `card-header ${css}` : 'card-header';
  cardBody.className = 'card-body';
  cardFooter.className = 'card-footer text-end';

  if (typeof head === 'string') {
    cardHeader.innerHTML = head;
  } else {
    cardHeader.appendChild(head);
  }

  if (bodyid) {
    cardBody.setAttribute('id', bodyid);
  }

  if (body) {
    if (typeof body === 'string') {
      cardBody.innerHTML = body;
    } else {
      cardBody.appendChild(body);
    }
  }

  if (footer) {
    if (typeof footer === 'string') {
      cardFooter.innerHTML = footer;
    } else {
      cardFooter.appendChild(footer);
    }
  }

  card.appendChild(cardHeader);
  card.appendChild(cardBody);

  if (footer) {
    card.appendChild(cardFooter);
  }

  cont.appendChild(card);

  return cont;
}

function createPanelWide(head, body, footer, bodyid, css, panelId, type = '') {
  return createPanelInternal({ head, body, footer, bodyid, css, panelId, type });
}

function createPanel(head, body, footer, bodyid, css, panelId, type = '', containerClass = 'col-lg-6') {
  return createPanelInternal({ head, body, footer, bodyid, css, panelId, type, containerClass });
}

function resolvePanelStyle(panelStyle = '') {
  if (!panelStyle || panelStyle === 'card-default') {
    return { css: '' };
  }

  return { css: panelStyle };
}

function createSection(id, titleKey, schemaProps, icon, introTitleKey, helpPanelId = null, panelType = '', containerClass = 'col-lg-6') {
  const containerId = `conf_cont_${id}`;
  const bodyContainerId = `editor_body_${id}`;
  const editorContainerId = `editor_container_${id}`;
  const { css, type } = resolvePanelStyle(panelType);
  const isHelpPanelOptions = typeof helpPanelId === 'object' && helpPanelId !== null;
  const resolvedHelpPanelId = isHelpPanelOptions ? helpPanelId.helpPanelId : helpPanelId;
  const shouldAppendHelpPanel = isHelpPanelOptions
    ? Boolean(helpPanelId.helpPanelId)
    : helpPanelId !== false;
  $('#conf_cont').append(createRow(containerId));

  const sectionContainer = $(`#${containerId}`);
  sectionContainer.append(createOptPanel(icon, $.i18n(titleKey), bodyContainerId, `btn_submit_${id}`, css, undefined, type, containerClass));

  if (shouldAppendHelpPanel) {
    sectionContainer.append(createHelpTable(schemaProps, $.i18n(titleKey), resolvedHelpPanelId, containerClass));
  }

  if (globalThis.showOptHelp && introTitleKey) {
    createHint('intro', $.i18n(introTitleKey), bodyContainerId);
  }

  $(`#${bodyContainerId}`).append(`<div id="${editorContainerId}"></div>`);
}

function createSystemSection(id, titleKey, schemaProps, icon, introTitleKey, helpPanelId = null) {
  return createSection(id, titleKey, schemaProps, icon, introTitleKey, helpPanelId, 'card-system');
}

function appendPanel(id, titleKey, icon, panelType = '') {
  const containerId = `conf_cont_${id}`;
  const bodyContainerId = `editor_body_${id}`;
  const { css, type } = resolvePanelStyle(panelType);
  $('#conf_cont').append(createRow(containerId));
  $(`#${containerId}`)
    .append(createOptPanel(icon, $.i18n(titleKey), bodyContainerId, `btn_submit_${id}`, css, undefined, type));

  $(`#${bodyContainerId}`).append(`<div id="editor_container_${id}"></div>`);
}

function appendSystemPanel(id, titleKey, icon) {
  return appendPanel(id, titleKey, icon, 'card-system');
}

function createSelGroup(group) {
  const el = document.createElement('optgroup');
  el.setAttribute('label', group);
  return el;
}

function createSelOpt(opt, title = opt) {
  const el = document.createElement('option');
  el.setAttribute('value', opt);
  el.textContent = title;
  return el;
}

function createSel(array, group, split) {
  if (array.length !== 0) {
    const el = createSelGroup(group);
    for (const element of array) {
      let opt;
      if (split) {
        const [value, label] = element.split(":");
        opt = createSelOpt(value, label);
      } else {
        opt = createSelOpt(element);
      }
      el.appendChild(opt);
    }
    return el;
  }
}

function performTranslation() {
  $('[data-i18n]').i18n();
}

function encode_utf8(s) {
  return btoa(new TextEncoder().encode(s).reduce((data, byte) => data + String.fromCodePoint(byte), ''));
}

function getReleases(callback) {
  $.ajax({
    url: globalThis.gitHubReleaseApiUrl,
    method: 'GET',
    error: function () {
      callback(false);
    },
    success: function (releases) {
      globalThis.gitHubVersionList = releases;

      // Initialize release categories
      const defaultRelease = { tag_name: '0.0.0' };
      let highestRelease = { ...defaultRelease };
      let highestAlphaRelease = { ...defaultRelease };
      let highestBetaRelease = { ...defaultRelease };
      let highestRcRelease = { ...defaultRelease };

      // Iterate through releases
      releases.forEach((release) => {

        if (release.tag_name === "nightly") return;
        if (release.draft) return;

        if (release.tag_name.includes('alpha') && semverLite.gt(release.tag_name, highestAlphaRelease.tag_name)) {
          highestAlphaRelease = release;
        } else if (release.tag_name.includes('beta') && semverLite.gt(release.tag_name, highestBetaRelease.tag_name)) {
          highestBetaRelease = release;
        } else if (release.tag_name.includes('rc') && semverLite.gt(release.tag_name, highestRcRelease.tag_name)) {
          highestRcRelease = release;
        } else if (semverLite.gt(release.tag_name, highestRelease.tag_name)) {
          highestRelease = release;
        }
      });

      // Update global variables with the latest releases
      globalThis.latestStableVersion = highestRelease;
      globalThis.latestBetaVersion = highestBetaRelease;
      globalThis.latestAlphaVersion = highestAlphaRelease;
      globalThis.latestRcVersion = highestRcRelease;

      // Determine the latest version based on the watched branch
      const { watchedVersionBranch } = globalThis.serverConfig.general;

      if (watchedVersionBranch === "Beta" && semverLite.gt(highestBetaRelease.tag_name, highestRelease.tag_name)) {
        globalThis.latestVersion = highestBetaRelease;
      } else if (watchedVersionBranch === "Alpha") {
        globalThis.latestVersion = semverLite.gt(highestAlphaRelease.tag_name, highestBetaRelease.tag_name)
          ? highestAlphaRelease
          : highestBetaRelease;
      } else {
        globalThis.latestVersion = highestRelease;
      }

      // Fallback handling if no stable or beta release exists
      if (globalThis.latestVersion.tag_name === '0.0.0') {
        if (highestBetaRelease.tag_name !== '0.0.0') {
          globalThis.latestVersion = highestBetaRelease;
        } else if (highestAlphaRelease.tag_name !== '0.0.0') {
          globalThis.latestVersion = highestAlphaRelease;
        }
      }

      // Execute the callback with success
      callback(true);
    }
  });
}

function handleDarkMode() {
  document.documentElement.setAttribute("data-bs-theme", "dark");

  if (!document.querySelector('link[href="../css/darkMode.css"]')) {
    $("<link/>", {
      rel: "stylesheet",
      type: "text/css",
      href: "../css/darkMode.css"
    }).appendTo("head");
  }

  setStorage("darkMode", "on");
  $('#btn_darkmode_icon').removeClass('fa fa-moon-o').addClass('mdi mdi-white-balance-sunny');
  $('#btn_darkmode_label').text('Light Mode');
  $('.navbar-brand-logo').attr("src", 'img/hyperion/logo_negativ.png');
}

function encodeHTML(s) {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
}

const loadedScripts = [];

function isScriptLoaded(src) {
  return loadedScripts.includes(src);
}

function loadScript(src, callback, ...params) {
  if (isScriptLoaded(src)) {
    debugMessage('Script ' + src + ' already loaded');
    if (callback && typeof callback === 'function') {
      callback(...params);
    }
    return;
  }

  const script = document.createElement('script');
  script.src = src;

  script.onload = function () {
    debugMessage('Script ' + src + ' loaded successfully');
    loadedScripts.push(src);

    if (callback && typeof callback === 'function') {
      callback(...params);
    }
  };

  document.head.appendChild(script);
}

// Function to reverse the transformed config into the legacy format
function reverseTransformConfig(serverConfig, instanceId) {
  const { global, instances } = serverConfig;

  // Initialize the resulting legacy config
  const legacyConfig = {};

  // Add global settings to the legacy config
  if (global?.settings) {
    Object.assign(legacyConfig, global.settings);
  }

  // Find the instance with the matching id and add its settings
  const instance = instances?.find(inst => inst.id === instanceId);
  if (instance?.settings) {
    Object.assign(legacyConfig, instance.settings);
  }

  return legacyConfig;
}

function debounce(fn, delay = 100) {
  let timerId = null;

  const debounced = (...args) => {
    clearTimeout(timerId);
    timerId = setTimeout(() => {
      timerId = null;
      fn(...args);
    }, delay);
  };

  debounced.cancel = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };

  return debounced;
}


const applyResponsiveActionButtonsLayout = (submitButton, defaultsButton) => {
  if (!submitButton) {
    return;
  }

  const container = submitButton.parentElement;
  if (container) {
    container.classList.add('d-flex', 'flex-column', 'flex-sm-row', 'gap-2', 'align-items-end', 'justify-content-sm-end');
  }

  submitButton.classList.add('w-auto');
  submitButton.classList.remove('w-100', 'w-sm-auto');

  if (defaultsButton) {
    defaultsButton.classList.remove('me-2');
    defaultsButton.classList.add('w-auto');
    defaultsButton.classList.remove('w-100', 'w-sm-auto');
  }
};

const choicesInstances = new WeakMap();

/**
 * Initialize (or re-initialize) a Choices.js searchable select with common Hyperion defaults.
 * Preserves existing <optgroup> structure and option order.
 */
function initChoicesSelect(target, options = {}) {
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el || typeof Choices !== 'function') {
    return null;
  }

  destroyChoicesSelect(el);

  const instance = new Choices(el, {
    searchEnabled: true,
    itemSelectText: '',
    shouldSort: false,
    shouldSortItems: false,
    placeholder: true,
    placeholderValue: $.i18n('edt_conf_enum_please_select'),
    noResultsText: $.i18n('edt_conf_enum_no_results'),
    itemSelectText: $.i18n('edt_conf_enum_item_select'),
    ...options
  });

  choicesInstances.set(el, instance);
  return instance;
}

function destroyChoicesSelect(target) {
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el) {
    return;
  }

  const instance = choicesInstances.get(el);
  if (instance) {
    try {
      instance.destroy();
    } catch {
      // Ignore teardown errors on already-detached DOM
    }
    choicesInstances.delete(el);
  }
}

function setChoicesSelectValue(target, value, triggerChange = false) {
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el) {
    return;
  }

  const instance = choicesInstances.get(el);
  if (instance) {
    instance.setChoiceByValue(value);
  } else {
    el.value = value;
  }

  if (triggerChange) {
    $(el).trigger('change');
  }
}