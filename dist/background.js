(() => {
  // src/background.js
  browser.runtime.onInstalled.addListener(async () => {
    const result = await browser.storage.local.get("settings");
    if (!result.settings) {
      await browser.storage.local.set({
        settings: {
          enabled: true,
          imageFilterEnabled: true,
          keywordFilterEnabled: true,
          nsfwThreshold: 0.6,
          sexyThreshold: 0.75,
          blurAmount: 12,
          keywords: [
            "onlyfans",
            "nsfw",
            "18+",
            "explicit",
            "nude",
            "naked",
            "adult content",
            "porn",
            "xxx",
            "lewd",
            "erotic"
          ],
          blockedAccounts: []
        }
      });
      console.log("[TwitterFilter] Default settings saved.");
    }
  });
  browser.webRequest.onHeadersReceived.addListener(
    (details) => {
      const headers = details.responseHeaders.filter(
        (h) => h.name.toLowerCase() !== "access-control-allow-origin"
      );
      headers.push({ name: "Access-Control-Allow-Origin", value: "*" });
      return { responseHeaders: headers };
    },
    { urls: ["*://pbs.twimg.com/*"] },
    ["blocking", "responseHeaders"]
  );
})();
