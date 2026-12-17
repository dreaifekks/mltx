export async function checkHelp(popup, check) {
  const button = popup.locator("#help");
  const version = popup.locator("#version");
  const state = () => popup.evaluate(() => {
    const help = document.querySelector("#help");
    const box = document.querySelector("#helpBox");
    const version = document.querySelector("#version");
    const r = help.getBoundingClientRect();
    const v = (version.hidden ? document.querySelector("#versionLabel") : version).getBoundingClientRect();
    const head = document.querySelector(".head").getBoundingClientRect();
    return {
      aligned: r.left > v.right && r.right === head.right && Math.abs(r.top - v.top) < 4,
      open: !box.hidden && help.getAttribute("aria-expanded") === "true",
      closed: box.hidden && help.getAttribute("aria-expanded") === "false",
      notes: !document.querySelector("#changelog").hidden && version.getAttribute("aria-expanded") === "true",
      fits: document.body.offsetWidth === 320 && document.body.scrollWidth === 320 && box.scrollWidth <= box.clientWidth,
      labels: [help.title, help.getAttribute("aria-label"), document.querySelector("#helpTitle").textContent,
        document.querySelector("#helpClose").getAttribute("aria-label"), ...[...box.querySelectorAll("a")].map((a) => a.textContent)],
      links: [...box.querySelectorAll("a")].map((a) => [a.href, a.target, a.rel]),
    };
  });

  const initial = await state();
  check("the help button starts collapsed beside the version", initial.closed && initial.aligned && await button.textContent() === "?", initial);
  await button.click();
  const repo = "https://github.com/dreaifekks/mltx";
  const links = (await state()).links;
  check("help links open the repository and issues in separate tabs", JSON.stringify(links) ===
    JSON.stringify([repo, repo + "/issues"].map((url) => [url, "_blank", "noopener noreferrer"])), links);
  for (const [lang, title, close, repository, issue] of [
    ["zh", "帮助与反馈", "关闭", "GitHub 仓库", "反馈问题"],
    ["en", "Help and feedback", "Close", "GitHub repository", "Report an issue"],
    ["ja", "ヘルプとフィードバック", "閉じる", "GitHub リポジトリ", "問題を報告"],
  ]) {
    await popup.selectOption("#lang", lang);
    const card = await state();
    check("help updates live and fits at 320px in " + lang, card.open && card.aligned && card.fits &&
      card.labels.join() === [title, title, title, close, repository, issue].join(), card);
  }
  if (await version.isVisible()) {
    await version.click();
    const notes = await state();
    await button.click();
    const help = await state();
    check("the changelog and help replace each other", notes.closed && notes.notes && help.open && !help.notes &&
      await version.getAttribute("aria-expanded") === "false" && await popup.locator("#changelog").isHidden());
  }
  await popup.click("#helpClose");
  const closed = await state();
  await button.click();
  const reopened = await state();
  await button.click();
  check("the close button and question mark both dismiss help", closed.closed && reopened.open && (await state()).closed);
}
