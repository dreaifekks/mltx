# mltx privacy policy

Last updated: 2026-12-19

mltx is a browser extension that changes how x.com looks in your browser. It has no
servers, no accounts, no analytics and no ads. The developer receives none of your data.

## What it reads

While you use x.com, mltx reads the page in your browser to lay it out. It reads the text,
author and link card of posts to compare them with your muted words. This happens on your
device, and the result only decides whether a post is shown. To preload account avatars,
mltx reads avatar URLs from the account switcher and can use account IDs to find those
URLs in the page's data.

## What it stores

Your settings are the muted words, default flow, theme, side panel behaviour, side panel
refresh time, column count and language. They are stored in two places on your device:

- **The extension's local storage.** Only the extension can read it.
- **x.com's `localStorage`, under `xm-settings`.** The sidebar's open state is there too,
  under `xm-nav`. mltx saves the last page colors under `xm-surface` for the loading
  skeleton and up to 12 avatar URLs under `xm-avatars` to preload the account menu.
  These URLs can remain after you switch accounts. Because this storage belongs to
  x.com, X's own scripts on that site are able to read it, muted words included.

Removing the extension deletes its local storage. The `x.com` entries stay until you clear
that site's data in your browser.

## What it sends

The extension sends nothing to the developer or to any third party. Side panels and the
post window show X's own pages in frames. On X's newer interface, your browser can
request X's About page (`/settings/about`) in a hidden frame once the feed settles
to speed up the first post you open. It can also run X's own account menu preload.
On both interfaces the browser can request avatar images from X before you open the
menu. X's privacy policy covers these requests.

## What it changes

The home loading skeleton uses a local stylesheet (`adoptedStyleSheets`) and adds
no elements to the page.

On x.com pages framed by x.com, mltx removes the `X-Frame-Options` response header.
It does not do this for any other site or any other kind of request. If you choose a
black or white theme, mltx sets the page's `data-theme` attribute on the newer
interface. On the older interface it changes the theme values the page reads
from `night_mode` and `matchMedia`. X's saved preference stays as it was.

## Chrome Web Store limited use

The use of information received from Google APIs will adhere to the Chrome Web Store User
Data Policy, including the Limited Use requirements. mltx does not sell user data, transfer
it to anyone, use it for advertising, or use it for anything other than the features
described here.

## Contact

Questions go to the issues page: <https://github.com/dreaifekks/mltx/issues>

---

# mltx 隐私政策

最后更新：2026-12-19

mltx 是一个只改变 x.com 在你浏览器里显示方式的扩展。它没有服务器、账号、统计或广告，开发者
收不到你的任何数据。

**读取的内容。** 为了排版，mltx 会在你的浏览器里读取 x.com 页面，并读取帖子的正文、作者和
链接卡片，与你设置的屏蔽词比较。这些都在你的设备上完成，结果只决定帖子是否显示。
为了预载头像，mltx 会从账号切换菜单读取头像网址，也可能根据账号 ID 在页面数据中查找对应的头像网址。

**保存的内容。** 设置包括屏蔽词、默认流向、主题、侧边面板行为、面板刷新时间、列数和语言，都保存在
你的设备上。一份在扩展自己的存储里，只有扩展能读取。另一份在 x.com 的 `localStorage` 里
（`xm-settings`，侧栏展开状态在 `xm-nav`）。为了在加载时沿用页面配色并预载账号菜单，mltx
还会在这里保存上次的页面配色（`xm-surface`）和最多 12 个头像网址（`xm-avatars`）。切换账号后，
这些网址仍可能保留。这部分存储属于 x.com，
所以 X 自己的脚本能够读到，包括屏蔽词。卸载扩展会删除扩展存储，x.com 上的条目要在浏览器里
清除该网站数据才会消失。

**发送的内容。** 扩展不向开发者或任何第三方发送数据。侧边面板和帖子浮窗在 frame 中显示 X
自己的页面。首页布局稳定后，浏览器可能会在隐藏的浮窗中预载 X 的「关于」页（`/settings/about`），
以加快首次打开帖子的速度。新版界面还可能触发 X 自带的账号菜单预载。新旧界面都可能在你打开菜单前
向 X 请求头像图片。这些请求受 X 的隐私政策约束。

**改动的内容。** 首页加载时的骨架屏使用本地样式表（`adoptedStyleSheets`），不会向页面添加元素。
仅对被 x.com 嵌入的 x.com 页面，mltx 会移除 `X-Frame-Options` 响应头，
其他网站和其他类型的请求不受影响。选择黑色或白色主题时，真实 cookie 不变。

**Chrome 网上应用店有限使用声明。** 对从 Google API 获得的信息的使用将遵守 Chrome Web Store
User Data Policy，包括其中的 Limited Use 要求。mltx 不出售、不转让用户数据，也不把它用于广告
或这里说明的功能以外的用途。

**联系方式。** 问题请提交到 <https://github.com/dreaifekks/mltx/issues>
