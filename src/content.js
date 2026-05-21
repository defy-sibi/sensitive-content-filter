/**
 * Twitter Content Filter - Content Script
 *
 * Flow:
 * 1. Load NSFWJS model once on startup
 * 2. MutationObserver watches for new tweets entering the DOM
 * 3. Each tweet is scanned: text keywords + images via NSFWJS
 * 4. Flagged tweets are hidden immediately
 */
import '@tensorflow/tfjs';
import * as nsfwjs from 'nsfwjs';

(async () => {
  // ─── Config & State ───────────────────────────────────────────────────────

  const DEFAULT_SETTINGS = {
    enabled: true,
    imageFilterEnabled: true,
    keywordFilterEnabled: true,
    nsfwThreshold: 0.6,    // Combined score (porn + sexy + hentai) above this = hide
    sexyThreshold: 0.75,   // Standalone "sexy" threshold
    keywords: [
      "onlyfans", "nsfw", "18+", "explicit", "nude", "naked",
      "adult content", "porn", "xxx", "lewd", "erotic"
    ],
    blockedAccounts: []
  };

  let settings = { ...DEFAULT_SETTINGS };
  let model = null;
  let modelLoading = false;
  const processedTweets = new WeakSet();

  // ─── Settings ─────────────────────────────────────────────────────────────

  async function loadSettings() {
    return new Promise(resolve => {
      browser.storage.local.get("settings", result => {
        if (result.settings) settings = { ...DEFAULT_SETTINGS, ...result.settings };
        resolve();
      });
    });
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg.type === "SETTINGS_UPDATE") {
      settings = { ...settings, ...msg.settings };
    }
  });

  // ─── Model ────────────────────────────────────────────────────────────────

  async function loadModel() {
    if (model || modelLoading) return;
    modelLoading = true;
    try {
      model = await nsfwjs.load();
      console.log("[TwitterFilter] NSFWJS model loaded ✓");
    } catch (err) {
      console.error("[TwitterFilter] Failed to load model:", err);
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
      const predictions = await model.classify(corsImg);
      const scores = {};
      predictions.forEach(p => { scores[p.className] = p.probability; });
      return scores;
    } catch {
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

  // ─── Stats ────────────────────────────────────────────────────────────────

  const stats = { keywordBlocked: 0, imageBlocked: 0, accountBlocked: 0 };

  function recordStat(type) {
    stats[type]++;
    browser.storage.local.set({ stats });
  }

  // ─── Filters ──────────────────────────────────────────────────────────────

  function containsBlockedKeyword(text) {
    if (!settings.keywordFilterEnabled) return false;
    const lower = text.toLowerCase();
    return settings.keywords.some(kw => lower.includes(kw.toLowerCase()));
  }

  function isBlockedAccount(tweetElement) {
    if (!settings.blockedAccounts.length) return false;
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
    return tweetElement.querySelector('[data-testid="tweetText"]')?.innerText || "";
  }

  function getTweetImages(tweetElement) {
    return Array.from(tweetElement.querySelectorAll(
      'img[src*="pbs.twimg.com/media"], img[src*="pbs.twimg.com/ext_tw_video_thumb"], img[src*="pbs.twimg.com/amplify_video_thumb"]'
    ));
  }

  function hideTweet(tweetElement) {
    if (tweetElement.dataset.filtered) return;
    tweetElement.dataset.filtered = "true";
    tweetElement.style.display = "none";
  }

  // ─── Tweet Processor ──────────────────────────────────────────────────────

  async function processTweet(tweetElement) {
    if (!settings.enabled) return;
    if (processedTweets.has(tweetElement)) return;
    if (tweetElement.dataset.filtered) return;
    processedTweets.add(tweetElement);

    // 1. Account blocklist (instant)
    if (isBlockedAccount(tweetElement)) {
      recordStat("accountBlocked");
      hideTweet(tweetElement);
      return;
    }

    // 2. Keyword filter (instant)
    if (containsBlockedKeyword(getTweetText(tweetElement))) {
      recordStat("keywordBlocked");
      hideTweet(tweetElement);
      return;
    }

    // 3. Image classification
    if (!settings.imageFilterEnabled || !model) return;

    let images = getTweetImages(tweetElement);

    // If no images yet, wait for them to appear in DOM
    if (images.length === 0) {
      await new Promise(resolve => {
        const imgObserver = new MutationObserver(() => {
          if (getTweetImages(tweetElement).length > 0) {
            imgObserver.disconnect();
            resolve();
          }
        });
        imgObserver.observe(tweetElement, { childList: true, subtree: true });
        // Fallback timeout — give up after 5s
        setTimeout(() => { imgObserver.disconnect(); resolve(); }, 5000);
      });
      images = getTweetImages(tweetElement);
    }

    for (const img of images) {
      if (!img.complete) {
        await new Promise(resolve => {
          img.addEventListener("load", resolve, { once: true });
          img.addEventListener("error", resolve, { once: true });
        });
      }
      const scores = await classifyImage(img);
      if (isNSFW(scores)) {
        recordStat("imageBlocked");
        hideTweet(tweetElement);
        return;
      }
    }
  }

  // ─── DOM Observation ──────────────────────────────────────────────────────

  function findTweetRoots(node) {
    const results = [];
    if (node.nodeType !== Node.ELEMENT_NODE) return results;
    if (node.matches?.('[data-testid="tweet"]')) {
      results.push(node.closest('[data-testid="cellInnerDiv"]') || node);
    }
    node.querySelectorAll?.('[data-testid="tweet"]').forEach(el => {
      results.push(el.closest('[data-testid="cellInnerDiv"]') || el);
    });
    return results;
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        findTweetRoots(node).forEach(tweet => processTweet(tweet));
      }
    }
  });

  // Handle SPA navigation
  let lastUrl = location.href;
  new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      setTimeout(scanExistingTweets, 1000);
    }
  }).observe(document, { subtree: true, childList: true });

  function scanExistingTweets() {
    document.querySelectorAll('[data-testid="tweet"]').forEach(el => {
      processTweet(el.closest('[data-testid="cellInnerDiv"]') || el);
    });
  }

  // ─── Init ─────────────────────────────────────────────────────────────────

  await loadSettings();
  observer.observe(document.body, { childList: true, subtree: true });
  scanExistingTweets();
  if (settings.imageFilterEnabled) loadModel();

  console.log("[TwitterFilter] Content script running ✓");
})();