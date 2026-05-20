/**
 * Twitter Content Filter - Content Script
 * 
 * Flow:
 * 1. Load NSFWJS model once on startup
 * 2. MutationObserver watches for new tweets entering the DOM
 * 3. Each tweet is scanned: text keywords + images via NSFWJS
 * 4. Flagged tweets are blurred with an overlay; user can click to reveal
 */
import * as tf from '@tensorflow/tfjs';
import * as nsfwjs from 'nsfwjs';
(async () => {
  // ─── Config & State ───────────────────────────────────────────────────────

  const DEFAULT_SETTINGS = {
    enabled: true,
    imageFilterEnabled: true,
    keywordFilterEnabled: true,
    nsfwThreshold: 0.6,       // Combined score (porn + sexy + hentai) above this = blur
    sexyThreshold: 0.75,      // Standalone "sexy" threshold (less aggressive)
    blurAmount: 12,           // px
    keywords: [
      "onlyfans", "nsfw", "18+", "explicit", "nude", "naked",
      "adult content", "porn", "xxx", "lewd", "erotic"
    ],
    blockedAccounts: []       // Twitter @handles to always blur
  };

  let settings = { ...DEFAULT_SETTINGS };
  let model = null;
  let modelLoading = false;
  let processedTweets = new WeakSet(); // avoid double-processing

  // ─── Load settings from storage ──────────────────────────────────────────

  async function loadSettings() {
    return new Promise(resolve => {
      browser.storage.local.get("settings", result => {
        if (result.settings) {
          settings = { ...DEFAULT_SETTINGS, ...result.settings };
        }
        resolve();
      });
    });
  }

  // Listen for settings updates from popup
  browser.runtime.onMessage.addListener((msg) => {
    if (msg.type === "SETTINGS_UPDATE") {
      settings = { ...settings, ...msg.settings };
    }
    if (msg.type === "GET_STATS") {
      browser.runtime.sendMessage({ type: "STATS", stats: getStats() });
    }
  });

  // ─── NSFWJS Model ─────────────────────────────────────────────────────────

  async function loadModel() {
    if (model || modelLoading) return;
    modelLoading = true;
    try {
      // Model files must be in extension's /models/ directory
      // Download instructions in README.md
      model = await nsfwjs.load();
      console.log("[TwitterFilter] NSFWJS model loaded ✓");
    } catch (err) {
      console.error("[TwitterFilter] Failed to load model:", err);
      console.warn("[TwitterFilter] Image filtering disabled. See README for model setup.");
    }
    modelLoading = false;
  }

async function classifyImage(imgElement) {
  if (!model) return null;
  try {
    const corsImg = new Image();
    corsImg.crossOrigin = "anonymous";
    corsImg.src = imgElement.src;
    await new Promise((resolve, reject) => {
      corsImg.onload = resolve;
      corsImg.onerror = reject;
    });
    console.log("[TwitterFilter] Classifying:", imgElement.src);
    const predictions = await model.classify(corsImg);
    console.log("[TwitterFilter] Predictions:", predictions);
    const scores = {};
    predictions.forEach(p => { scores[p.className] = p.probability; });
    return scores;
  } catch (err) {
    console.error("[TwitterFilter] Classification error:", err);
    return null;
  }
}

  function isNSFW(scores) {
    if (!scores) return false;
    const combined = (scores.Porn || 0) + (scores.Hentai || 0) + (scores.Sexy || 0);
    if (combined >= settings.nsfwThreshold) return true;
    if ((scores.Sexy || 0) >= settings.sexyThreshold) return true;
    return false;
  }

  // ─── Stats tracking ───────────────────────────────────────────────────────

  const stats = { keywordBlocked: 0, imageBlocked: 0, accountBlocked: 0 };
  function getStats() { return { ...stats }; }

  // ─── Keyword Filter ───────────────────────────────────────────────────────

  function containsBlockedKeyword(tweetText) {
    if (!settings.keywordFilterEnabled) return false;
    const lower = tweetText.toLowerCase();
    return settings.keywords.some(kw => lower.includes(kw.toLowerCase()));
  }

  function isBlockedAccount(tweetElement) {
    if (!settings.blockedAccounts.length) return false;
    // Twitter renders @handle in various places; try data attributes and links
    const links = tweetElement.querySelectorAll('a[href^="/"]');
    for (const link of links) {
      const handle = link.getAttribute("href")?.replace("/", "").toLowerCase();
      if (handle && settings.blockedAccounts.map(a => a.toLowerCase()).includes(handle)) {
        return true;
      }
    }
    return false;
  }

  // ─── DOM Helpers ──────────────────────────────────────────────────────────

  function getTweetText(tweetElement) {
    // Twitter's tweet text lives in [data-testid="tweetText"]
    const textEl = tweetElement.querySelector('[data-testid="tweetText"]');
    return textEl ? textEl.innerText : "";
  }

function getTweetImages(tweetElement) {
  const all = tweetElement.querySelectorAll('img');
  const media = tweetElement.querySelectorAll(
    'img[src*="pbs.twimg.com/media"], img[src*="pbs.twimg.com/ext_tw_video_thumb"], img[src*="pbs.twimg.com/amplify_video_thumb"]'
  );
  console.log("[TwitterFilter] All imgs:", all.length, "Media imgs:", media.length);
  return Array.from(media);
}

  function applyBlur(tweetElement, reason) {
    if (tweetElement.dataset.filtered) return; // already filtered
    tweetElement.dataset.filtered = "true";
    tweetElement.dataset.filterReason = reason;

    // Wrap tweet content in a blur container
    const wrapper = document.createElement("div");
    wrapper.className = "tcf-blur-wrapper";
    wrapper.style.cssText = `
      position: relative;
      filter: blur(${settings.blurAmount}px);
      transition: filter 0.3s ease;
      pointer-events: none;
      user-select: none;
    `;

    // Overlay with reveal button
    const overlay = document.createElement("div");
    overlay.className = "tcf-overlay";
    overlay.style.cssText = `
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      z-index: 10;
      pointer-events: all;
      cursor: pointer;
      gap: 6px;
    `;
    overlay.innerHTML = `
      <span style="font-size:11px;color:#888;font-family:system-ui;background:rgba(255,255,255,0.85);padding:4px 10px;border-radius:12px;backdrop-filter:blur(4px);">
        🛡️ Filtered · <strong style="color:#1d9bf0">${reason}</strong> · Click to reveal
      </span>
    `;

    overlay.addEventListener("click", (e) => {
      e.stopPropagation();
      wrapper.style.filter = "none";
      wrapper.style.pointerEvents = "all";
      wrapper.style.userSelect = "auto";
      overlay.remove();
      tweetElement.dataset.revealed = "true";
    });

    // Move tweet's children into wrapper
    const tweetArticle = tweetElement.querySelector('article') || tweetElement;
    tweetArticle.style.position = "relative";
    tweetArticle.appendChild(overlay);
    tweetArticle.style.filter = `blur(${settings.blurAmount}px)`;
    tweetArticle.style.transition = "filter 0.3s ease";

    // Put overlay outside the blur
    tweetArticle.style.filter = "none";
    tweetArticle.style.position = "relative";

    const container = document.createElement("div");
    container.style.position = "relative";
    tweetArticle.parentNode.insertBefore(container, tweetArticle);

    const blurInner = document.createElement("div");
    blurInner.style.cssText = `filter: blur(${settings.blurAmount}px); pointer-events:none; user-select:none;`;
    container.appendChild(blurInner);
    blurInner.appendChild(tweetArticle);
    container.appendChild(overlay);

    tweetElement.dataset.filteredContainer = "true";
  }

  // ─── Main tweet processor ─────────────────────────────────────────────────

  async function processTweet(tweetElement) {
    console.log("[TwitterFilter] processTweet called", tweetElement);
    if (!settings.enabled) return;
    if (processedTweets.has(tweetElement)) return;
    if (tweetElement.dataset.filtered) return;
    processedTweets.add(tweetElement);

    // 1. Account blocklist check (instant)
    if (isBlockedAccount(tweetElement)) {
      stats.accountBlocked++;
      applyBlur(tweetElement, "Blocked account");
      return;
    }

    // 2. Keyword check (instant)
    const text = getTweetText(tweetElement);
    if (containsBlockedKeyword(text)) {
      stats.keywordBlocked++;
      applyBlur(tweetElement, "Keyword match");
      return;
    }

    // 3. Image classification (async, only if model loaded)
    if (!settings.imageFilterEnabled || !model) return;

    // Wait for images to load into the DOM
  let images = getTweetImages(tweetElement);
  if (images.length === 0) {
    await new Promise(resolve => setTimeout(resolve, 2000));
    images = getTweetImages(tweetElement);
  }
    console.log("[TwitterFilter] Images found:", images.length, images.map(i => i.src));
    for (const img of images) {
      // Wait for image to load if not already
      if (!img.complete) {
        await new Promise(resolve => {
          img.addEventListener("load", resolve, { once: true });
          img.addEventListener("error", resolve, { once: true });
        });
      }

      const scores = await classifyImage(img);
      console.log("[TwitterFilter] isNSFW result:", isNSFW(scores), scores);
      if (isNSFW(scores)) {
        stats.imageBlocked++;
        const topClass = scores
          ? Object.entries(scores).sort((a, b) => b[1] - a[1])[0][0]
          : "NSFW";
        applyBlur(tweetElement, `AI: ${topClass}`);
        return; // one flagged image is enough to blur the whole tweet
      }
    }
  }

  // ─── MutationObserver — watch for new tweets ──────────────────────────────

  function findTweetRoots(node) {
    // Tweets are wrapped in [data-testid="tweet"] or their parent cell
    const results = [];
    if (node.nodeType !== Node.ELEMENT_NODE) return results;

    // Direct match
    if (node.matches?.('[data-testid="tweet"]')) {
      results.push(node.closest('[data-testid="cellInnerDiv"]') || node);
    }

    // Children
    node.querySelectorAll?.('[data-testid="tweet"]').forEach(el => {
      results.push(el.closest('[data-testid="cellInnerDiv"]') || el);
    });

    return results;
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        const tweets = findTweetRoots(node);
        tweets.forEach(tweet => processTweet(tweet));
      }
    }
  });

  // Also handle SPA navigation (Twitter changes URL without full page reload)
  let lastUrl = location.href;
  new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      // Re-scan visible tweets after navigation
      setTimeout(scanExistingTweets, 1000);
    }
  }).observe(document, { subtree: true, childList: true });

  function scanExistingTweets() {
    document.querySelectorAll('[data-testid="tweet"]').forEach(el => {
      const root = el.closest('[data-testid="cellInnerDiv"]') || el;
      processTweet(root);
    });
  }

  // ─── Init ─────────────────────────────────────────────────────────────────

  await loadSettings();

  // Start observing DOM
  observer.observe(document.body, { childList: true, subtree: true });

  // Scan tweets already in DOM
  scanExistingTweets();

  // Load model (non-blocking — keyword filter works immediately)
  if (settings.imageFilterEnabled) {
    loadModel();
  }

  console.log("[TwitterFilter] Content script running ✓");
})();
