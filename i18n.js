// The words the extension itself shows: the settings and the hints on its buttons. Loaded in
// the popup, and in the page's own world beside masonry.js. chrome.i18n won't do for these:
// that world can't reach it, and it can't follow the language setting. _locales only holds
// what the manifest shows.
globalThis.__xmI18n = (() => {
  const STRINGS = {
    zh: {
      mute: "屏蔽词",
      mutePlaceholder: "每行一个，也可以用逗号分开",
      muteHint: "正文、作者或链接卡片含这些词的帖子不显示，不分大小写。你点开的帖子和它的上文不受影响。",
      flow: "默认流向",
      flowV: "竖向",
      flowH: "横向",
      theme: "主题",
      themeAuto: "跟随 X",
      themeDark: "黑色",
      themeLight: "白色",
      themeNote: "切换主题时，打开的 X 页面会自动刷新。",
      panel: "左栏链接",
      panelSheet: "侧边面板",
      panelSame: "当前页跳转",
      panelTab: "新标签页",
      panelKeep: "侧边面板内容刷新时间",
      keep0: "不刷新",
      keep1: "1 分钟",
      keep5: "5 分钟",
      keep15: "15 分钟",
      keep30: "30 分钟",
      keep60: "1 小时",
      cols: "列数",
      colsAuto: "自动",
      lang: "语言",
      langAuto: "跟随浏览器",
      navExpand: "展开侧边栏",
      navCollapse: "收起侧边栏",
      flowToVertical: "切换到纵向流",
      flowToSideways: "切换到横向流",
      timelines: "时间线",
      whatsNew: "更新内容",
      whatsNewTitle: "v{v} 更新内容",
      help: "帮助与反馈",
      repository: "GitHub 仓库",
      reportIssue: "反馈问题",
      close: "关闭",
      acctSwitchLabel: "切换账号",
      acctCurrent: "当前",
      copyLink: "复制链接",
    },
    en: {
      mute: "Muted words",
      mutePlaceholder: "One per line, or separated by commas",
      muteHint: "Hides posts with these words in their text, author or link card, ignoring case. The post you open and what it answers always show.",
      flow: "Default flow",
      flowV: "Vertical",
      flowH: "Sideways",
      theme: "Theme",
      themeAuto: "Follow X",
      themeDark: "Black",
      themeLight: "White",
      themeNote: "Open X pages reload when the theme changes.",
      panel: "Sidebar links",
      panelSheet: "Side panel",
      panelSame: "Same tab",
      panelTab: "New tab",
      panelKeep: "Side panel refresh time",
      keep0: "Never",
      keep1: "1 minute",
      keep5: "5 minutes",
      keep15: "15 minutes",
      keep30: "30 minutes",
      keep60: "1 hour",
      cols: "Columns",
      colsAuto: "Auto",
      lang: "Language",
      langAuto: "Follow browser",
      navExpand: "Expand sidebar",
      navCollapse: "Collapse sidebar",
      flowToVertical: "Switch to vertical flow",
      flowToSideways: "Switch to sideways flow",
      timelines: "Timelines",
      whatsNew: "What's new",
      whatsNewTitle: "What's new in v{v}",
      help: "Help and feedback",
      repository: "GitHub repository",
      reportIssue: "Report an issue",
      close: "Close",
      acctSwitchLabel: "Switch account",
      acctCurrent: "Current",
      copyLink: "Copy link",
    },
    ja: {
      mute: "ミュートワード",
      mutePlaceholder: "1 行に 1 語、またはカンマ区切り",
      muteHint: "本文、投稿者、リンクカードにこれらの語を含む投稿を非表示にします。大文字と小文字は区別しません。開いた投稿とその返信先は常に表示されます。",
      flow: "デフォルトの向き",
      flowV: "縦",
      flowH: "横",
      theme: "テーマ",
      themeAuto: "X に合わせる",
      themeDark: "黒",
      themeLight: "白",
      themeNote: "テーマを変更すると、開いている X のページが再読み込みされます。",
      panel: "サイドバーのリンク",
      panelSheet: "サイドパネル",
      panelSame: "同じタブ",
      panelTab: "新しいタブ",
      panelKeep: "サイドパネルの更新間隔",
      keep0: "更新しない",
      keep1: "1 分",
      keep5: "5 分",
      keep15: "15 分",
      keep30: "30 分",
      keep60: "1 時間",
      cols: "列数",
      colsAuto: "自動",
      lang: "言語",
      langAuto: "ブラウザに合わせる",
      navExpand: "サイドバーを開く",
      navCollapse: "サイドバーを閉じる",
      flowToVertical: "縦スクロールに切り替え",
      flowToSideways: "横スクロールに切り替え",
      timelines: "タイムライン",
      whatsNew: "更新内容",
      whatsNewTitle: "v{v} の新機能",
      help: "ヘルプとフィードバック",
      repository: "GitHub リポジトリ",
      reportIssue: "問題を報告",
      close: "閉じる",
      acctSwitchLabel: "アカウントを切り替え",
      acctCurrent: "現在",
      copyLink: "リンクをコピー",
    },
  };

  const CHANGELOG = {
    "0.5.8": {
      zh: [
        "修复打开侧边面板或帖子浮窗滚动时，背景瀑布流偶发穿透毛玻璃遮罩闪烁的问题",
        "修复在帖子浮窗左栏横滑多图轮播时，触控板手势被纵向滚动误拦截导致卡顿与抖动的问题",
        "加固浮层打开期间的底层滚动锁，并修复原生确认弹窗在部分页面结构下被侧边面板或帖子浮窗遮挡的问题",
      ],
      en: [
        "Fix the background feed occasionally flashing through the blurred backdrop while scrolling in side panels or the post window",
        "Fix horizontal trackpad swipes on multi-photo carousels in the post window being intercepted by vertical pane scrolling",
        "Harden the background scroll lock while overlays are open and ensure X's native confirmation dialogs always appear above panels and the post window",
      ],
      ja: [
        "サイドパネルや投稿ウィンドウをスクロールした際、背後のタイムラインがぼかし背景を突き抜けて一瞬ちらつく問題を修正",
        "投稿ウィンドウの複数画像カルーセルをトラックパッドで横スワイプした際、縦スクロールに奪われて引っかかる問題を修正",
        "オーバーレイ表示中の背景スクロールロックを強化し、X の確認ダイアログがパネルや投稿ウィンドウの背後に隠れる問題を修正",
      ],
    },
    "0.5.7": {
      zh: [
        "新增左下角账号转盘：在头像上滚动滚轮选择账号，停下后蓝环走满自动切换，点击或回车立即切换；切换中保持目标头像显示，避免重复触发",
        "悬停头像可预览其他账号；帖子右上角新增复制干净链接按钮，有 Grok 图标时排在其左侧",
        "修复侧边面板打开时的闪烁，以及下拉时滚轮被误捕获的问题",
      ],
      en: [
        "New bottom-left account turntable: scroll over your avatar to pick an account; it switches once the blue ring fills, or right away on click or Enter, and holds the target avatar while X finishes switching",
        "Hover your avatar to preview other accounts; posts get a copy-clean-link button, placed left of the Grok icon when present",
        "Fix side panel flashing on open and the wheel being captured while pulling down",
      ],
      ja: [
        "左下にアカウントターンテーブルを追加：アイコン上でホイールを回して選び、青いリングが満ちると自動で切り替え、クリックや Enter で即座に切り替え。切り替え中は対象アイコンを表示し、二重操作を防止",
        "アイコンにホバーすると他のアカウントをプレビュー。投稿にクリーンなリンクのコピーボタンを追加し、Grok アイコンがある場合はその左に配置",
        "サイドパネルを開く際のちらつきと、引き下げ時にホイールが奪われる問題を修正",
      ],
    },
    "0.5.6": {
      zh: [
        "修复 Chromium 156 下首页首屏图片加载优先级被降级的问题，加快首屏图片显示",
        "修复帖子浮窗与侧边面板在重开或超时刷新时的加载卡顿、慢网串帖与浏览器后退失效问题",
        "统一顶层浮窗与历史导航管理，精简扩展体积并提升三端运行稳定性",
      ],
      en: [
        "Restore high fetch priority for first-screen images on Chromium 156 so visible photos load faster on Home",
        "Fix loading stalls, slow-network post mix-ups, and swallowed browser Back presses when reopening or refreshing panels and the post window",
        "Unify top-frame overlay and history handling for a smaller, steadier extension across Chrome, Firefox, and Safari",
      ],
      ja: [
        "Chromium 156 でホーム画面内の画像の読み込み優先度が下がる問題を修正し、最初の画像表示を高速化",
        "投稿ウィンドウやサイドパネルを再表示・再読み込みした際の読み込み停滞、低速回線での表示ずれ、ブラウザの「戻る」が効かない問題を修正",
        "オーバーレイと履歴の管理を統合し、Chrome・Firefox・Safari 全体での動作を軽量化・安定化",
      ],
    },
    "0.5.5": {
      zh: [
        "打开 X 的设置或验证弹窗时，保留首页瀑布流、帖子双栏和滚动位置",
        "优先加载首页首屏图片，修复新帖提示让第一列下移的问题",
        "兼容首页和帖子浮窗使用不同列表的情况，减少首条回复加载时的跳动",
      ],
      en: [
        "Keep the Home grid, post panes, and scroll position in place when X opens settings or verification dialogs",
        "Load visible images first on Home and keep the new-posts indicator from pushing down the first column",
        "Support different list layouts on Home and in the post window, and reduce jumps as the first reply loads",
      ],
      ja: [
        "X の設定や確認ダイアログを開いても、ホームの段組み、投稿の2ペイン表示、スクロール位置を維持",
        "ホームで画面内の画像を優先して読み込み、新着通知で先頭の列が下にずれる問題を修正",
        "ホームと投稿ウィンドウでリストの表示方式が異なる場合に対応し、最初の返信を読み込む際の位置ずれを軽減",
      ],
    },
    "0.5.4": {
      zh: [
        "放大帖子浮窗左栏单张竖图的展示尺寸，并限制细长竖条多图轮播的最大高度，避免短帖图片上下超出浮窗底栏",
        "加快首页瀑布流首屏图片加载速度，并修复新版列表顶部新帖提示条导致回退单列的问题",
        "修复发帖弹窗、长文章入口与图片灯箱关闭时的浏览器历史跳转冲突",
      ],
      en: [
        "Scale single portrait photos up in the post window and cap tall multi-photo carousels so short posts stay above the bottom bars",
        "Speed up first-screen image loading on Home and fix the new-posts row triggering a single-column fallback",
        "Fix browser history jumps when closing the post composer, opening Articles, or dismissing media overlays",
      ],
      ja: [
        "投稿ウィンドウ左ペインの縦長1枚画像を拡大し、縦長カルーセルの高さを制限して短い投稿で下部バーからはみ出さないよう調整",
        "ホーム画面のファーストビュー画像の読み込みを高速化し、新着表示行で単一列へ戻る問題を修正",
        "投稿作成ダイアログや記事ページ、画像ビューア操作時のブラウザ履歴の競合を修正",
      ],
    },
    "0.5.3": {
      zh: ["接入 Chrome 应用商店自动发布流水线（功能无变更）"],
      en: ["Automate Chrome Web Store publishing in release CI (no functional changes)"],
      ja: ["リリース CI からの Chrome ウェブストア自動公開に対応（機能変更なし）"],
    },
    "0.5.2": {
      zh: [
        "兼容新版 x.com 灰度放量的自研虚拟列表架构，修复命中灰度账号首页短暂黑屏后回退单列的问题",
        "设置弹窗右上角新增「?」帮助与反馈按钮，可一键打开 GitHub 仓库或提交问题",
      ],
      en: [
        "Support X's newer in-house virtualized timeline engine so accounts in that rollout load the masonry grid instead of falling back after a blank wait",
        "Add a ? help button in the top-right corner of the popup with quick links to the GitHub repository and issue tracker",
      ],
      ja: [
        "x.com の新しい独自仮想リスト構造に対応し、対象アカウントで一時的に暗転して単一列へ戻る問題を修正",
        "設定ポップアップ右上に「?」ヘルプボタンを追加し、GitHub リポジトリと Issue ページへすぐアクセス可能に",
      ],
    },
    "0.5.1": {
      zh: [
        "自动识别新旧两套 x.com 网页界面，兼容未放量地区与旧版布局",
        "修复新版界面时间线单帖字段调整后大部分独立推文被跳过的问题",
        "新版界面首页布局稳定后后台静默预热浮窗，加快首次点开帖子的速度",
      ],
      en: [
        "Automatically detect X's newer and older web interfaces so both layouts work side by side",
        "Fix standalone posts being skipped on the newer interface after X renamed the timeline item field",
        "Warm the hidden post window after the home grid settles on the newer interface so the first post opens faster",
      ],
      ja: [
        "新旧両方の x.com Web インターフェースを自動判別し、旧レイアウト地域でもそのまま動作",
        "新インターフェースで単体ポストのフィールド名変更により大半の投稿がスキップされる問題を修正",
        "新インターフェースでホーム画面の安定後に投稿ウィンドウを事前読み込みし、初回表示を高速化",
      ],
    },
    "0.5.0": {
      zh: [
        "全面适配新版 x.com 网页架构（瀑布流、侧边面板、帖子浮窗与主题）",
        "帖子浮窗内切换上下游会话平滑过渡，点进帖子活动时保留左栏原会话",
        "零回复帖子的「查看引用」统一归入右侧面板顶栏",
      ],
      en: [
        "Adapt masonry feed, side panels, post window, and themes to X's new web architecture",
        "Smoothly transition across thread posts in the post window and keep the conversation visible while viewing post activity",
        "Move View quotes into the right pane's top bar on posts without replies",
      ],
      ja: [
        "新しい x.com の Web 構造に全面対応（マソンリー、サイドパネル、投稿ウィンドウ、テーマ）",
        "投稿ウィンドウ内のスレッド移動を滑らかにし、投稿のアクティビティ表示中も左側に会話を保持",
        "返信のない投稿でも「引用を表示」を右パネル上部に配置",
      ],
    },
    "0.4.3": {
      zh: [
        "点开帖子浮窗后锁定背景瀑布流位置，不再意外向下滚动",
        "点开图片进入原生视图后，点击下方回复也会在浮窗内打开",
        "修复 Safari 中宽图多图卡片小幅滑动滚不到下一张的问题",
        "在帖子浮窗内点击图片时直接占满整个浏览器页面显示",
      ],
      en: [
        "Lock background feed scroll while the post window is open so the timeline stays put",
        "Clicking replies inside X's native photo viewer now opens them in the post window",
        "Fix small horizontal scrolls snapping back on wide multi-photo cards in Safari",
        "Clicking an image inside the post window now expands it to fill the browser viewport",
      ],
      ja: [
        "投稿ウィンドウ表示中に背景タイムラインのスクロール位置を固定",
        "画像ビューア内の返信クリックも投稿ウィンドウで開くように改善",
        "Safari で幅広の複数画像カードが小さなスクロールで進まない問題を修正",
        "投稿ウィンドウ内の画像クリック時にブラウザ全体へ拡大表示",
      ],
    },
  };

  // The setting if it names a language, otherwise the first of the browser's that we have.
  function resolve(setting, preferred = navigator.languages) {
    if (STRINGS[setting]) return setting;
    for (const tag of preferred) {
      const base = tag.toLowerCase().split("-")[0];
      if (STRINGS[base]) return base;
    }
    return "en";
  }

  function changelog(setting, version) {
    const entry = CHANGELOG[version];
    return entry ? entry[resolve(setting)] || entry.en : null;
  }

  return { resolve, t: (setting, key) => STRINGS[resolve(setting)][key], changelog };
})();
