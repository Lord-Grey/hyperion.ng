// imageStream.js
// Single owner of the LED image stream. Reference-counted via named subscribers.
// Only this module should send imagestream-start / imagestream-stop.

const imageStream = (() => {
  const subscribers = new Map(); // name -> callback(imageDataUrl)
  let active = false;
  let activeInstance = null;

  function send(cmd, instanceId) {
    sendToHyperion("ledcolors", cmd, {}, instanceId);
  }

  function start() {
    const instanceId = globalThis.currentHyperionInstance;

    // Instance changed while streaming: stop the old one first
    if (active && activeInstance !== null && activeInstance !== instanceId) {
      send("imagestream-stop", activeInstance);
    }

    send("imagestream-start", instanceId);
    activeInstance = instanceId;
    active = true;
    globalThis.imageStreamActive = true; // keep legacy flag in sync
  }

  function stop() {
    send("imagestream-stop", activeInstance ?? globalThis.currentHyperionInstance);
    activeInstance = null;
    active = false;
    globalThis.imageStreamActive = false;
  }

  // Dispatch incoming frames to all subscribers
  $(globalThis.hyperion)
    .off("cmd-ledcolors-imagestream-update.imageStream")
    .on("cmd-ledcolors-imagestream-update.imageStream", (event) => {
      const img = event.response?.data?.image;
      if (!img) return;
      subscribers.forEach((cb) => {
        try {
          cb(img);
        } catch (e) {
          console.error("imageStream subscriber failed:", e);
        }
      });
    });

  // Socket (re)connected: the server lost our stream, so always resend start
  $(globalThis.hyperion)
    .off("open.imageStream")
    .on("open.imageStream", () => {
      if (subscribers.size > 0 && globalThis.currentHyperionInstance != null) start();
    });

  // Instance changed: restart only if the stream isn't already on that instance.
  // Requires the app to trigger { type: "instance-switched" } on $(globalThis.hyperion)
  // from instanceSwitch() / updateUiOnInstance() when the instance actually changes.
  $(globalThis.hyperion)
    .off("instance-switched.imageStream")
    .on("instance-switched.imageStream", () => {
      if (subscribers.size === 0) return;
      const current = globalThis.currentHyperionInstance;

      if (current == null) {
        // No instance anymore: stop the old stream, nothing to start
        if (active) stop();
        return;
      }
      if (current !== activeInstance) start();
    });

  return {
    subscribe(name, cb) {
      subscribers.set(name, cb);
      if (!active) start();
    },
    unsubscribe(name) {
      subscribers.delete(name);
      if (subscribers.size === 0 && active) stop();
    },
    isActive: () => active
  };
})();

export { imageStream };