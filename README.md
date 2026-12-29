# anotes

A small blog. Posts are Markdown files, SQLite holds the rest, and `/admin` is the panel to write and manage it all.

## Start

Needs Node.js 24 or newer.

```
npm install
npm start
```

Blog: http://localhost:4400. Admin: http://localhost:4400/admin

The first time, `/admin` asks for a setup code. It is in `data/setup-code.txt` and in the window where the blog runs. There is no default password. Forgot yours? Run `npm run reset-password`; posts and settings stay.

## Write by hand

Every post is `content/posts/<address>.md` and every page is `content/pages/<address>.md`. Edit them in any editor. The blog notices within two seconds.

```yaml
---
title: My post
date: 2026-12-29T10:00:00Z      # a later date schedules the post
tags: [Linux, Windows]
image: /content/images/2026/12/photo.png
imageAlt: What the image shows
description: One sentence for search engines
draft: true                     # remove this line to publish
---

Text in Markdown.
```

Only `title` is needed. A quote that starts with `[!NOTE]`, `[!TIP]` or `[!WARNING]` becomes a box. HTML works too.

## Where things are

| What | Where |
| --- | --- |
| Posts, pages, images, files, trash | `content/` |
| Sign-in, settings, earlier versions, search index | `data/anotes.db` (SQLite) |
| Look of the blog: HTML and CSS | `theme/` (shows at the next page load) |
| Look of the admin panel | `admin/` |
| Markdown, code colours, boxes | `src/markdown.js` |
| Public addresses | `src/public.js` |
| Admin addresses | `src/admin.js` |
| Sign-in and passwords | `src/auth.js` |

To back up everything, stop the blog and copy `content/` and `data/`. The backup button in the panel holds `content/` and the settings, but not the sign-in or earlier versions.

## Options

Environment variables: `PORT` (4400), `HOST` (127.0.0.1, this computer only), `CONTENT_DIR`, `DATA_DIR`, `THEME_DIR`, `MAX_UPLOAD_MB` (50).

## Behind a proxy or tunnel

The blog never redirects between http and https and never needs to know which one a visitor used, so a proxy that reports the wrong one can't cause a redirect loop. The proxy should pass on the visitor's address in `CF-Connecting-IP` or `X-Forwarded-For`; it is used to slow down password guesses.

## Tests

`npm test` starts the real blog with its own empty folders and checks it.
