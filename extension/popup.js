/**
 * Badgester extension popup.
 *
 * Pairing: the user generates a one-time code in the Badgester app and
 * types it here; we exchange it for a bearer token and keep the token in
 * chrome.storage.local (never synced, never sent anywhere but the user's
 * own Badgester app address).
 *
 * Saving: "Read this page" injects extractJobFromPage into the active tab
 * (activeTab — access exists only because the user clicked the extension).
 * The user reviews/edits every field, then "Save" POSTs to their app.
 * No background script, no passive collection, no auto-apply.
 */
(function () {
  "use strict";
  var api = typeof browser !== "undefined" ? browser : chrome;
  var KEYS = { appUrl: "badgesterAppUrl", token: "badgesterToken" };

  var els = {};
  ["pair-view", "save-view", "app-url", "pair-code", "pair-btn", "read-btn",
   "fields", "f-title", "f-company", "f-location", "f-description", "f-url",
   "save-btn", "disconnect-btn", "status"].forEach(function (id) {
    els[id] = document.getElementById(id);
  });

  function setStatus(message, kind) {
    els.status.textContent = message || "";
    els.status.className = kind || "";
  }

  function storageGet(keys) {
    return new Promise(function (resolve) {
      var maybePromise = api.storage.local.get(keys, resolve);
      if (maybePromise && typeof maybePromise.then === "function") maybePromise.then(resolve);
    });
  }
  function storageSet(values) {
    return new Promise(function (resolve) {
      var maybePromise = api.storage.local.set(values, resolve);
      if (maybePromise && typeof maybePromise.then === "function") maybePromise.then(resolve);
    });
  }
  function storageRemove(keys) {
    return new Promise(function (resolve) {
      var maybePromise = api.storage.local.remove(keys, resolve);
      if (maybePromise && typeof maybePromise.then === "function") maybePromise.then(resolve);
    });
  }

  /** App address must be https (http only for localhost development). */
  function normalizeAppUrl(raw) {
    try {
      var url = new URL(String(raw || "").trim());
      var isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
      if (url.protocol !== "https:" && !(isLocal && url.protocol === "http:")) return null;
      return url.origin;
    } catch (e) {
      return null;
    }
  }

  function postJson(appUrl, path, body, token) {
    return fetch(appUrl + path, {
      method: "POST",
      headers: Object.assign(
        { "Content-Type": "application/json" },
        token ? { Authorization: "Bearer " + token } : {},
      ),
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { status: res.status, data: data };
      });
    });
  }

  function show(view) {
    els["pair-view"].hidden = view !== "pair";
    els["save-view"].hidden = view !== "save";
  }

  function refresh() {
    return storageGet([KEYS.appUrl, KEYS.token]).then(function (stored) {
      if (stored[KEYS.appUrl]) els["app-url"].value = stored[KEYS.appUrl];
      show(stored[KEYS.token] && stored[KEYS.appUrl] ? "save" : "pair");
    });
  }

  els["pair-btn"].addEventListener("click", function () {
    var appUrl = normalizeAppUrl(els["app-url"].value);
    var code = els["pair-code"].value.trim();
    if (!appUrl) return setStatus("Enter your Badgester app address (https).", "error");
    if (!code) return setStatus("Enter the pairing code from your Badgester account page.", "error");
    els["pair-btn"].disabled = true;
    setStatus("Connecting…");
    postJson(appUrl, "/api/extension/pair", { code: code })
      .then(function (result) {
        if (!result.data.ok || !result.data.token) {
          throw new Error(result.data.message || "Pairing failed. Generate a fresh code and try again.");
        }
        var values = {};
        values[KEYS.appUrl] = appUrl;
        values[KEYS.token] = result.data.token;
        return storageSet(values);
      })
      .then(function () {
        els["pair-code"].value = "";
        setStatus("Connected. Open a job posting and read the page.", "ok");
        show("save");
      })
      .catch(function (err) {
        setStatus(err.message || "Could not reach your Badgester app. Check the address.", "error");
      })
      .finally(function () { els["pair-btn"].disabled = false; });
  });

  els["read-btn"].addEventListener("click", function () {
    els["read-btn"].disabled = true;
    setStatus("Reading this page…");
    api.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      var tab = tabs && tabs[0];
      if (!tab || typeof tab.id !== "number") {
        els["read-btn"].disabled = false;
        return setStatus("No active tab to read.", "error");
      }
      api.scripting.executeScript(
        { target: { tabId: tab.id }, func: extractJobFromPage },
        function (results) {
          els["read-btn"].disabled = false;
          if (api.runtime.lastError || !results || !results[0] || !results[0].result) {
            return setStatus(
              "This page can't be read (browser pages are off-limits). Open a job posting and try again.",
              "error",
            );
          }
          var job = results[0].result;
          els["f-title"].value = job.title || "";
          els["f-company"].value = job.company || "";
          els["f-location"].value = job.location || "";
          els["f-description"].value = job.description || "";
          els["f-url"].value = job.url || "";
          els.fields.hidden = false;
          setStatus(job.title ? "Check the details, then save." : "Add a job title, then save.", "ok");
        },
      );
    });
  });

  els["save-btn"].addEventListener("click", function () {
    var job = {
      title: els["f-title"].value.trim(),
      company: els["f-company"].value.trim(),
      location: els["f-location"].value.trim(),
      description: els["f-description"].value.trim(),
      url: els["f-url"].value.trim(),
    };
    if (!job.title) return setStatus("A job title is required.", "error");
    els["save-btn"].disabled = true;
    setStatus("Saving…");
    storageGet([KEYS.appUrl, KEYS.token])
      .then(function (stored) {
        return postJson(stored[KEYS.appUrl], "/api/extension/save-job", job, stored[KEYS.token]);
      })
      .then(function (result) {
        if (result.status === 401) {
          return storageRemove([KEYS.token]).then(function () {
            show("pair");
            throw new Error(result.data.message || "Pairing expired. Connect again with a fresh code.");
          });
        }
        if (!result.data.ok) throw new Error(result.data.message || "Save failed. Try again.");
        setStatus(result.data.message || "Saved to your Badgester tracker.", "ok");
      })
      .catch(function (err) {
        setStatus(err.message || "Could not reach your Badgester app.", "error");
      })
      .finally(function () { els["save-btn"].disabled = false; });
  });

  els["disconnect-btn"].addEventListener("click", function () {
    storageRemove([KEYS.token]).then(function () {
      els.fields.hidden = true;
      show("pair");
      setStatus("Disconnected on this browser. You can also revoke access in Badgester → Account.", "ok");
    });
  });

  refresh();
})();
