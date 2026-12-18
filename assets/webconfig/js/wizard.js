//clear priority and other tasks if people reload the page or lost connection while a wizard was active
$(globalThis.hyperion).one("ready", function (event) {
  if (getStorage("wizardactive") === 'true') {
    requestPriorityClear();
    setStorage("wizardactive", false);
  }
});
 
$("#btn_wizard_colorcalibration").click(async function () {
  const { colorCalibrationKodiWizard } = await import('./wizards/colorCalibrationKodiWizard.js');
  colorCalibrationKodiWizard.start();
});
 
$('#btn_wizard_byteorder').on('click', async () => {
  const { rgbByteOrderWizard } = await import('./wizards/rgbByteOrderWizard.js');
  rgbByteOrderWizard.start();
});
 
function showWizardModal() {
  const modalElement = document.getElementById('wizard_modal');
  if (modalElement) {
    bootstrap.Modal.getOrCreateInstance(modalElement, { backdrop: 'static', keyboard: false }).show();
  }
}
 
function hideWizardModal() {
  const modalElement = document.getElementById('wizard_modal');
  if (modalElement) {
    bootstrap.Modal.getInstance(modalElement)?.hide();
  }
}
 
function resetWizard(reload) {
  hideWizardModal();
  requestPriorityClear();
  setStorage("wizardactive", false);
  $('#wizp1').toggle(true);
  $('#wizp2').toggle(false);
  $('#wizp3').toggle(false);
  if (!reload) {
    location.reload();
  }
}
 
function createLedDeviceWizards(ledType) {
 
  let data = {};
  let title;
  // Declared at function level: it is needed after the if/else chain below,
  // so it must not be a block scoped const inside the branches
  let wizardName;
 
  $('#btn_wiz_holder').html("");
  $('#btn_led_device_wiz').off();
  if (ledType == "philipshue") {
    $('#btn_wiz_holder').show();
    wizardName = ledType;
    data = { wizardName };
    title = 'wiz_hue_title';
  }
  else if (ledType == "nanoleaf") {
    $('#btn_wiz_holder').hide();
    wizardName = ledType;
    data = { wizardName };
    title = 'wiz_nanoleaf_user_auth_title';
  }
  else if (ledType == "homeassistant") {
    $('#btn_wiz_holder').hide();
    wizardName = "layoutLedPositions";
    data = { wizardName, ledType };
    title = 'wiz_layout_led_positions_title';
  }
  else if (ledType == "atmoorb") {
    $('#btn_wiz_holder').show();
    wizardName = ledType;
    data = { wizardName };
    title = 'wiz_atmoorb_title';
  }
  else if (ledType == "yeelight") {
    $('#btn_wiz_holder').show();
    wizardName = ledType;
    data = { wizardName };
    title = 'wiz_yeelight_title';
  }
 
  if (Object.keys(data).length !== 0) {
    startLedDeviceWizard(data, title, wizardName + "Wizard");
  }
}
 
function startLedDeviceWizard(data, hint, wizardName) {
  $('#btn_wiz_holder').html("")
  createHint("wizard", $.i18n(hint), "btn_wiz_holder", "btn_led_device_wiz");
  $('#btn_led_device_wiz').off();
  $('#btn_led_device_wiz').on('click', async (e) => {
    const { [wizardName]: winzardObject } = await import('./wizards/LedDevice_' + data.wizardName + '.js');
    winzardObject.start(e, data);
  });
}
 