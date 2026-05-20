/**
 * Popup script — load/save settings, update UI
 */

const $ = id => document.getElementById(id);

async function loadSettings() {
  const result = await browser.storage.local.get("settings");
  const s = result.settings || {};

  $("masterToggle").checked = s.enabled !== false;
  $("imageFilter").checked = s.imageFilterEnabled !== false;
  $("keywordFilter").checked = s.keywordFilterEnabled !== false;

  const nsfwThresh = s.nsfwThreshold ?? 0.6;
  $("nsfwThreshold").value = nsfwThresh;
  $("nsfwVal").textContent = nsfwThresh.toFixed(2);

  const blur = s.blurAmount ?? 12;
  $("blurAmount").value = blur;
  $("blurVal").textContent = blur + "px";

  $("keywords").value = (s.keywords || []).join("\n");
  $("blockedAccounts").value = (s.blockedAccounts || []).join("\n");
}

async function saveSettings() {
  const settings = {
    enabled: $("masterToggle").checked,
    imageFilterEnabled: $("imageFilter").checked,
    keywordFilterEnabled: $("keywordFilter").checked,
    nsfwThreshold: parseFloat($("nsfwThreshold").value),
    sexyThreshold: 0.75,
    blurAmount: parseInt($("blurAmount").value),
    keywords: $("keywords").value
      .split("\n")
      .map(k => k.trim())
      .filter(Boolean),
    blockedAccounts: $("blockedAccounts").value
      .split("\n")
      .map(a => a.replace("@", "").trim())
      .filter(Boolean)
  };

  await browser.storage.local.set({ settings });

  // Notify active Twitter tabs
  const tabs = await browser.tabs.query({ url: ["*://twitter.com/*", "*://x.com/*"] });
  tabs.forEach(tab => {
    browser.tabs.sendMessage(tab.id, { type: "SETTINGS_UPDATE", settings }).catch(() => {});
  });

  // Flash save button
  $("saveBtn").textContent = "Saved ✓";
  $("saveBtn").style.background = "#1a4a1a";
  setTimeout(() => {
    $("saveBtn").textContent = "Save settings";
    $("saveBtn").style.background = "";
  }, 1500);
}

// Live slider labels
$("nsfwThreshold").addEventListener("input", e => {
  $("nsfwVal").textContent = parseFloat(e.target.value).toFixed(2);
});
$("blurAmount").addEventListener("input", e => {
  $("blurVal").textContent = e.target.value + "px";
});

$("saveBtn").addEventListener("click", saveSettings);

// Check model status by pinging content script
async function checkModelStatus() {
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tabs[0] || (!tabs[0].url.includes("twitter.com") && !tabs[0].url.includes("x.com"))) {
      $("modelStatus").textContent = "ℹ Open Twitter/X to activate";
      $("modelStatus").className = "model-status warn";
      return;
    }
    // If we can message the tab, content script is running
    browser.tabs.sendMessage(tabs[0].id, { type: "GET_STATS" }, (response) => {
      if (browser.runtime.lastError) {
        $("modelStatus").textContent = "⚠ Content script not loaded";
        $("modelStatus").className = "model-status warn";
      }
    });
  } catch {
    // ignore
  }
}

// Init
loadSettings();
checkModelStatus();
