/**
 * MenuController
 * Encapsulates sidebar & top-navbar state, Bootstrap 5 collapse/offcanvas handling,
 * capability/instance visibility, and programmatic navigation (SwitchToMenuItem).
 */
const MenuController = (() => {
  const SIDE_MENU_SELECTOR = "#side-menu";
  const MAIN_NAV_SELECTOR = "#main-nav";
  const TOP_NAV_SELECTOR = "#top-navbar";
  const SIDEBAR_TOGGLE_SELECTOR = "#btn_sidebar_toggle";

  let initialized = false;

  function getSideMenu() {
    return document.querySelector(SIDE_MENU_SELECTOR);
  }

  function closeMobileSidebar() {
    const mainNav = document.querySelector(MAIN_NAV_SELECTOR);
    if (!mainNav || !globalThis.bootstrap) {
      return;
    }

    // Only auto-close on mobile viewports (< md = 768px)
    if (window.matchMedia("(min-width: 768px)").matches) {
      return;
    }

    if (mainNav.classList.contains("offcanvas") || mainNav.classList.contains("offcanvas-md")) {
      const offcanvas = globalThis.bootstrap.Offcanvas.getOrCreateInstance(mainNav);
      offcanvas.hide();
    } else if (mainNav.classList.contains("collapse") && mainNav.classList.contains("show")) {
      const collapse = globalThis.bootstrap.Collapse.getOrCreateInstance(mainNav);
      collapse.hide();
    }
  }

  function setActiveItem(targetEl) {
    const sideMenu = getSideMenu();
    if (!sideMenu || !targetEl) {
      return;
    }

    sideMenu.querySelectorAll(".nav-link.active").forEach((el) => {
      el.classList.remove("active");
      el.removeAttribute("aria-current");
    });

    targetEl.classList.remove("inactive");
    targetEl.classList.add("active");
    targetEl.setAttribute("aria-current", "page");

    const parentCollapse = targetEl.closest(".collapse");

    // Collapse any other open submenus
    sideMenu.querySelectorAll(".collapse.show").forEach((collapseEl) => {
      if (collapseEl !== parentCollapse && globalThis.bootstrap?.Collapse) {
        globalThis.bootstrap.Collapse.getOrCreateInstance(collapseEl, { toggle: false }).hide();
      }
    });

    // Expand parent submenu if target is nested
    if (parentCollapse && globalThis.bootstrap?.Collapse) {
      globalThis.bootstrap.Collapse.getOrCreateInstance(parentCollapse, { toggle: false }).show();
    }
  }

  function renderLanguageList(listEl) {
    if (!listEl || typeof availLang === "undefined" || typeof availLangText === "undefined") {
      return;
    }

    const activeLang =
      typeof resolveCurrentLanguage === "function"
        ? resolveCurrentLanguage().langLocale
        : (storedLang || "en");

    listEl.innerHTML = "";

    for (let i = 0; i < availLang.length; i++) {
      const code = availLang[i];
      const name = availLangText[i];
      const isActive = code === activeLang;

      const col = document.createElement("div");
      col.className = "col-12 col-sm-6 language-option-col";
      col.dataset.langCode = code.toLowerCase();
      col.dataset.langName = name.toLowerCase();

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `btn w-100 d-flex align-items-center justify-content-between text-start ${isActive ? "btn-primary active" : "btn-outline-secondary"}`;
      btn.dataset.lang = code;
      btn.setAttribute("aria-pressed", String(isActive));

      const labelWrap = document.createElement("span");
      labelWrap.className = "text-truncate";
      labelWrap.textContent = name;

      const meta = document.createElement("span");
      meta.className = "d-flex align-items-center gap-1 ms-2 small opacity-75 flex-shrink-0";
      meta.textContent = code.toUpperCase();

      if (isActive) {
        const check = document.createElement("i");
        check.className = "fa fa-check fa-fw ms-1";
        meta.appendChild(check);
      }

      btn.appendChild(labelWrap);
      btn.appendChild(meta);
      col.appendChild(btn);
      listEl.appendChild(col);
    }
  }

  function ensureLanguageModal() {
    let langModal = document.getElementById("language_modal");
    if (langModal) {
      return langModal;
    }

    langModal = document.createElement("div");
    langModal.id = "language_modal";
    langModal.className = "modal fade";
    langModal.tabIndex = -1;
    langModal.setAttribute("aria-labelledby", "language_modal_title");
    langModal.setAttribute("aria-hidden", "true");
    langModal.innerHTML = `
      <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title" id="language_modal_title">
              <i class="fa fa-globe fa-fw"></i>Language
            </h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
          </div>
          <div class="modal-body">
            <input type="search" id="language_search" class="form-control mb-3" placeholder="Search language..."
              aria-label="Search language" autocomplete="off">
            <div id="language_list" class="row g-2"></div>
          </div>
        </div>
      </div>`;

    document.body.appendChild(langModal);

    const langSearch = langModal.querySelector("#language_search");
    const langList = langModal.querySelector("#language_list");

    const filterLanguages = (query) => {
      const normalized = query.trim().toLowerCase();
      langList.querySelectorAll(".language-option-col").forEach((col) => {
        const matches =
          !normalized ||
          col.dataset.langName.includes(normalized) ||
          col.dataset.langCode.includes(normalized);
        col.classList.toggle("d-none", !matches);
      });
    };

    langSearch.addEventListener("input", () => {
      filterLanguages(langSearch.value);
    });

    langList.addEventListener("click", (e) => {
      const option = e.target.closest("button[data-lang]");
      if (!option) {
        return;
      }
      const newLang = option.dataset.lang;
      if (newLang && newLang !== storedLang) {
        setStorage("langcode", newLang);
        location.reload();
      } else if (typeof hideModal === "function") {
        hideModal(langModal);
      }
    });

    langModal.addEventListener("shown.bs.modal", () => {
      langSearch.focus();
    });

    renderLanguageList(langList);
    return langModal;
  }

  function openLanguagePicker() {
    const langModal = ensureLanguageModal();
    const langSearch = langModal.querySelector("#language_search");
    if (langSearch) {
      langSearch.value = "";
      langSearch.dispatchEvent(new Event("input"));
    }
    if (typeof showModal === "function") {
      showModal(langModal, { backdrop: true, keyboard: true });
    }
  }

  function init() {
    if (initialized) {
      return;
    }
    initialized = true;

    // Sidebar page links
    document.querySelectorAll(`${SIDE_MENU_SELECTOR} .mnava`).forEach((el) => {
      el.addEventListener("click", (e) => {
        setActiveItem(el);
        loadContent(e);
        window.scrollTo(0, 0);
        closeMobileSidebar();
      });
    });

    // Sidebar action buttons (wizards, system actions)
    document.querySelectorAll(`${SIDE_MENU_SELECTOR} .sidebar-action`).forEach((el) => {
      el.addEventListener("click", () => {
        closeMobileSidebar();
      });
    });

    // Language picker modal (created lazily on first click)
    const langBtn = document.getElementById("btn_setlang");
    if (langBtn) {
      langBtn.addEventListener("click", () => {
        if (langBtn.querySelector("button")?.disabled) {
          return;
        }
        openLanguagePicker();
      });
    }

    // Dark mode toggle
    $("#btn_darkmode").off("click.menu").on("click.menu", () => {
      const darkOn = getStorage("darkMode") === "on";
      setStorage("darkModeOverwrite", true);
      if (darkOn) {
        setStorage("darkMode", "off");
        location.reload();
      } else {
        handleDarkMode();
      }
    });

    // Scroll-based navbar brand logo visibility
    window.addEventListener(
      "scroll",
      () => {
        const logo = document.getElementById("navbar_brand_logo");
        if (logo) {
          logo.style.display = window.scrollY > 65 ? "none" : "";
        }
      },
      { passive: true }
    );
  }

  function show() {
    [MAIN_NAV_SELECTOR, TOP_NAV_SELECTOR, SIDEBAR_TOGGLE_SELECTOR].forEach((selector) => {
      document.querySelector(selector)?.classList.remove("d-none");
    });
  }

  function hide() {
    [MAIN_NAV_SELECTOR, TOP_NAV_SELECTOR, SIDEBAR_TOGGLE_SELECTOR].forEach((selector) => {
      document.querySelector(selector)?.classList.add("d-none");
    });
  }

  function syncActiveFromHash() {
    const tag = typeof getHashtag === "function" ? getHashtag() : "dashboard";
    const sideMenu = getSideMenu();
    if (!sideMenu || !tag) {
      return;
    }
    const targetEl = sideMenu.querySelector(`.mnava[href="#${tag}"]`);
    if (targetEl) {
      setActiveItem(targetEl);
    }
  }

  function updateCapabilities() {
    const grabbers = window.serverInfo?.grabbers;
    if (
      grabbers &&
      grabbers.screen.available.length === 0 &&
      grabbers.video.available.length === 0 &&
      grabbers.audio.available.length === 0
    ) {
      $("#MenuItemGrabber").hide();
      if (!globalThis.hyperion.isServiceEnabled("boblight")) {
        $("#MenuItemInstCapture").hide();
      }
    }

    if (!globalThis.hyperion.isServiceEnabled("effectengine")) {
      $("#MenuItemEffectsConfig").hide();
    }

    if (!window.defaultPasswordIsSet) {
      $("#btn_lock_ui, #btn_lock_ui_divider").show();
    }
  }

  function updateForInstance(inst) {
    if (inst === null) {
      $("#MenuItemLedInstances").closest("li").hide();
      $("#MenuItemRemoteControl, #MenuItemEffectsConfig, .menu-wizard-item, #btn_open_ledsim, #btn_streamer").hide();
      return;
    }

    $("#MenuItemLedInstances").show().closest("li").show();

    if (isInstanceRunning(inst)) {
      $("#MenuItemRemoteControl, .menu-wizard-item, #btn_open_ledsim").show();

      if (globalThis.hyperion.isServiceEnabled("effectengine")) {
        $("#MenuItemEffectsConfig").show();
      }

      if (getStorage("mediaStreamingSupported")) {
        $("#btn_streamer").show();
      }
    } else {
      $("#MenuItemRemoteControl, #MenuItemEffectsConfig, .menu-wizard-item, #btn_open_ledsim, #btn_streamer").hide();
    }
  }

  function switchTo(targetId, scrollTargetId) {
    const targetEl = document.getElementById(targetId);
    if (!targetEl) {
      return;
    }

    targetEl.click();
    setActiveItem(targetEl);
    closeMobileSidebar();

    if (scrollTargetId) {
      let counter = 0;
      const scrollTo = () => {
        if (counter >= 30) {
          return;
        }
        counter++;
        const scrollEl = document.getElementById(scrollTargetId);
        if (scrollEl) {
          scrollEl.scrollIntoView();
        } else {
          setTimeout(scrollTo, 100);
        }
      };
      scrollTo();
    }
  }

  return {
    init,
    show,
    hide,
    syncActiveFromHash,
    updateCapabilities,
    updateForInstance,
    setActiveItem,
    switchTo
  };
})();

globalThis.MenuController = MenuController;

function SwitchToMenuItem(target, item) {
  MenuController.switchTo(target, item);
}
