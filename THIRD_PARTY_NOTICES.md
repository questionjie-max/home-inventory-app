# 第三方素材与许可

本项目运行时零第三方依赖，不加载任何 CDN 资源。以下素材在开发阶段一次性内联/复制进仓库，离线可用。

## 图标：Lucide

- 来源：<https://lucide.dev>（lucide-static v0.469.0）
- 许可：ISC License；部分版权源自 Feather（MIT），版权归 Cole Bemis 2013–2022
- 使用方式：
  - `public/icons.js`：内联 SVG path 映射表（`window.icon(name, size, cls)`），24×24 viewBox、`stroke="currentColor"`、`stroke-width="2"`。
  - `public/icon.svg` 与 `public/icons/icon-*.png`：应用图标，使用 Lucide `package` 图形（stroke-width 1.75）。
  - `server.js` 演示数据占位图：使用 Lucide 图形生成 SVG（`SEED_DEMO=1` 时）。
- 许可全文：`public/icons/LICENSE-lucide.txt`

```
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```
