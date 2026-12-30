# Inkstead

A small blog. Posts are Markdown files, SQLite holds the rest, and `/admin` is the panel to write and manage it all.

- Write in the panel with a live preview, paste or drop whole `.md` files, or edit the files by hand.
- Drafts that save themselves, scheduled posts, earlier versions, tags, search, RSS and a trash that gives things back.
- Your own colours, icon, menus, hero picture and CSS, with a preview before you save.
- Two-step sign-in, backup and restore, and page views counted without cookies.
- [Posts by email](#posts-by-email), if you want them.

It is made for one author. There are no members, newsletters or comments.

## Start

Needs Node.js 24 or newer.

```
git clone https://github.com/marcuz-apl/inkstead.git
cd inkstead
npm install
npm start
```

Blog: http://localhost:4080. Admin: http://localhost:4080/admin

The first time, `/admin` asks for a setup code. It is in `data/setup-code.txt` and in the window where the blog runs. There is no default password. Forgot yours? See [Forgotten password or lost phone](#forgotten-password-or-lost-phone).

Two-step sign-in with an authenticator app is under Settings, Account: set it up with a QR code, turn it off, revoke a lost phone, or require it for everyone. If you lose your phone, sign in with a recovery code. If those are gone too, see the next part.

## Update

Stop the blog, then in its folder:

```
git pull
npm ci
npm start
```

`data/` and `.env` stay as they are. What changed is under [Releases](https://github.com/marcuz-apl/inkstead/releases).

## Forgotten password or lost phone

Both commands run where the blog runs, so visitors can't use them. Posts, media and settings stay as they are.

| | Directly on the computer, in the Inkstead folder | In a Docker container |
| --- | --- | --- |
| Forgotten password | `npm run reset-password` | `docker exec -it inkstead npm run reset-password` |
| Lost phone, no recovery codes left | `npm run reset-mfa` | `docker exec -it inkstead npm run reset-mfa` |

- **Windows PowerShell** may refuse `npm` because scripts are blocked. Type `npm.cmd` instead, as in `npm.cmd run reset-password`.
- **Docker:** `docker-compose.yml` runs an image that you build yourself, and names the container `inkstead`. If yours has another name, use that one, and keep the container running. On a Synology NAS, put `sudo` in front if Docker asks for permission.
- **Keep `data/` outside the container**, as a volume or a mounted folder. Otherwise your posts and sign-in are lost when the container is replaced.
- **In the container** the blog needs `HOST=0.0.0.0`, Node.js 24 and write access to `data/` only, so it can run without root rights. Start it with `node src/server.js`. `/health` answers `ok`. Keep `data/` on a disk of the machine itself, because SQLite isn't safe on a network share.
- **Keys:** `.dockerignore` keeps `.env` and `data/` out of the image. With `docker-compose.yml` they stay in `.env` beside it; after a change there, run `docker compose up -d` again.
- **Moving a blog:** stop it before you copy `data/`, so that the copy is complete.

`reset-password` asks you to type `yes`, removes the old sign-in, signs out every device and shows a **setup code**. That is a one-time code, not your new password: it proves that you are the one who runs the blog. Open `/admin`, enter the code, and choose a new user name and password. The code is also in `data/setup-code.txt`, and the file is deleted once the sign-in is made. Two-step sign-in has to be set up again.

`reset-mfa` also asks for `yes`. It turns off two-step sign-in and signs out every device; the user name and password stay.

## Write by hand

Every post is `data/content/posts/<year>/<month>/<address>.md` and every page is `data/content/pages/<address>.md`. Edit them in any editor. The blog notices within two seconds.

The year and month come from the date of the post; a draft without a date is in the month it was begun. They are only for order and never part of the web address, so two posts can't have the same file name. Changing the date in the panel moves the file. A post you add by hand can be in any folder below `posts`; one that lies directly in `posts` gets its year and month at the next start.

```yaml
---
title: My post
date: 2026-12-29T10:00:00Z      # a later date schedules the post
tags: [Linux, Windows]
image: /content/images/2026/12/photo.png
imageAlt: What the image shows
description: One sentence for search engines
draft: true                     # remove this line to publish
featured: true                  # shown at the top of the home page
imageCaption: Text under the main image
seoTitle: Another title for search engines
seoDescription: Another description for search engines
canonical: https://example.org/first    # where the text first appeared
hideHeader: true                # pages only: no title or main image
---

Text in Markdown.
```

Only `title` is needed. A quote that starts with `[!NOTE]`, `[!TIP]` or `[!WARNING]` becomes a box. HTML works too.

## The panel

- Drafts save by themselves while you write. A published post changes only when you press Update.
- Paste a whole `.md` file into the editor, or drop the file there. The Markdown stays exactly as it is. If the file begins with a title, date, tags or a summary, the editor offers to put them into the fields. Pictures that are still on your computer are listed, and you can choose them all at once.
- Publish asks "now or later". A scheduled post appears by itself while the blog is running.
- Ctrl+K finds any post, page, tag or setting. Inside the text it makes a link. Ctrl+S saves.
- Tags can be added, renamed, merged and deleted on their own page. Posts left without a tag are listed there as Untagged.
- In a list, tick several posts to publish, feature, tag, duplicate or trash them together.
- Media sorts files into System (logos, icons and pictures of the blog itself), Posts, Video, Documents and Other. Moving a file to another group never changes its address.
- The app icons for browser tabs and home screens are in Media, System. They follow the icon and its colour under Design, also when you choose a picture of your own. To change the drawing itself, replace the `icon` files in `theme/`.
- The video button in the editor uploads a video, up to the upload limit, or takes the address of a YouTube or Vimeo video. Browsers play .mp4 (H.264) best.
- Everything deleted goes to the trash first, tags included, and one click on Restore brings it back.
- Settings, Site design, Customize shows the blog beside the options while you change them. Nothing reaches the blog until you press Save.
- History shows how each earlier version looked before you bring it back.
- Analytics counts page views per day without cookies, for the last 7, 30 or 90 days or 12 months. Known bots are left out.

## Posts by email

You send an email to the blog, with one `.md` file and its pictures, and it becomes a draft. The blog only receives emails. It never sends any, not even an answer.

An email needs a mailbox that is always online, and the blog isn't one. So Resend or Gmail takes the email in, and the blog collects it there. The key or password only lets Inkstead open that mailbox and collect the emails. If the blog is on the internet and you have a domain at Cloudflare, Cloudflare can hand the emails over instead.

It is off until you fill in the file `.env`. Copy `.env.example` to `.env` in the same folder and open the copy in a text editor. What you save there works at once, without a restart. In a container, set the same names as environment variables instead.

| Line | What |
| --- | --- |
| `POST_SENDER` | Your own address, the one you send from |
| `POST_SECRET` | A secret word: at least 10 characters, no spaces and no `#` |
| `RESEND_API_KEY` | For Resend: the key |
| `RESEND_ADDRESS` | For Resend: the address you send your posts to. Emails to other addresses in the account are left alone. Empty: every address counts |
| `GMAIL_ADDRESS` | For Gmail: the address of the blog's mailbox |
| `GMAIL_APP_PASSWORD` | For Gmail: its app password |
| `CLOUDFLARE_EMAIL_KEY` | For Cloudflare: a long random key of your own, at least 32 letters and numbers |

If both Resend and Gmail are filled in, Resend is used. Cloudflare works alone or beside one of them. Settings, Advanced, Email posting shows which one is in use and whether anything is missing, and has a Test connection button.

### With Resend (recommended)

1. Make an account at [Resend](https://resend.com) only for the blog, because the key opens everything in the account. The free plan takes 100 emails a day, and you need no domain.
2. Find your address under [Emails, Receiving](https://resend.com/emails/receiving): three dots, Receiving address. Any name in front of it works, such as `post@abc123.resend.app`.
3. Make a key under [API keys](https://resend.com/api-keys). It needs Full access, because Sending access can't read emails and there is nothing in between.
4. Fill in `RESEND_API_KEY`, `RESEND_ADDRESS`, `POST_SENDER` and `POST_SECRET`.

Your emails pass through Resend, which keeps them for 30 days on the free plan. So nothing is lost while the blog is off for a while.

The blog asks `api.resend.com` for the list and downloads the emails from `cdn.resend.app`. Some routers and virus scanners block the second address. If the panel says that the emails can't be downloaded, allow it there.

### With a Gmail address

1. Make a new Gmail address only for the blog. Don't use your own.
2. Turn on 2-Step Verification there, and make an [app password](https://support.google.com/accounts/answer/185833).
3. In `.env`, leave `RESEND_API_KEY` empty, take away the `#` in front of `GMAIL_ADDRESS` and `GMAIL_APP_PASSWORD`, and fill those in with `POST_SENDER` and `POST_SECRET`.

Another mailbox works too if it has IMAP with a password. Fill in the two Gmail lines with its address and password, and add `MAILBOX_SERVER` (such as `imap.example.org`), `MAILBOX_PORT` if it isn't 993, and `MAILBOX_CHECKER` (see below). Outlook.com and Hotmail don't work, since Microsoft no longer allows a password for this.

### With your own domain at Cloudflare

An email to one address of your domain goes to a small Cloudflare Worker, and that hands it to the blog at `/api/email`. There is nothing to collect, so a post is there within moments. You need a domain at Cloudflare with Email Routing, and the blog must be on the internet with https, for example through a Cloudflare Tunnel.

1. Make a key: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
2. Give the blog `CLOUDFLARE_EMAIL_KEY`, `POST_SENDER` and `POST_SECRET`. Leave `RESEND_API_KEY` empty if you don't want to use Resend too.
3. In the folder `cloudflare`, put the Worker into your Cloudflare account, and give it the web address of the blog (such as `https://blog.example.org`) and the same key. The last two commands ask for them:

   ```
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put BLOG_URL
   npx wrangler secret put EMAIL_KEY
   ```

4. In the Cloudflare dashboard, under Compute, Email Service, Email Routing, Routing Rules, edit the rule of that one address, or make one. Choose the action Send to a Worker and the Worker `inkstead-email`.

If Cloudflare Access protects the whole blog, `/api/email` needs an exception (a Bypass policy for that path). The key protects it.

Cloudflare keeps no emails. When the blog is offline, the Worker fails, and Cloudflare [tells the mail server of the sender](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/#error-handling) to try again later. If that gives up, the sender gets a message that the email wasn't delivered. The errors are in the Worker's logs in the dashboard.

### Sending a post

Put the secret word first or last in the subject. Attach one `.md` file and its pictures. A picture that the text names by its file name is put in that place. Pictures that the text doesn't name go into the post too: the first becomes the main image if the post has none, and the others are added at the end. The first time, the blog also takes emails of the last 24 hours.

Under Settings, Advanced, Email posting you choose:

- **How often the blog checks for new emails:** from every 5 minutes to once a day, while it is running. After a problem it tries again every five minutes. Check now looks right away.
- **Whether it publishes them:** normally an email becomes a draft. With Publish automatically it is public as soon as the blog collects it, and its date is the time you sent the email, even if the file gives another date. A file with `draft: true` at the top stays a draft.

What keeps others out:

- The connection is always encrypted, and Resend or the mail server has to prove its name.
- Only your address is accepted, and only when Resend, Cloudflare or the mail server confirms that it is real (DMARC or DKIM). Without a clear answer, the email is refused. A From line alone proves nothing. For a mail server other than Gmail or Fastmail, the blog has to know the name under which it writes this down: send yourself one email, and the list of refused emails shows that name. Put it in `MAILBOX_CHECKER`, but only if you recognise it.
- The secret word must be right. It is taken out of the subject.
- Pictures are recognised by what is in them, and SVG files are left out. HTML in the text is shown as text until you press Allow HTML in the editor (the line `html: false` in the file).
- An email makes at most one post and never replaces one. The limits are 25 MB for each email, 1 MB for its text and 20 posts a day.
- Refused emails get no answer, but are listed in the panel. Resend and the mailbox are only read, so nothing there changes.

The key, the password and the secret word are only in `.env`. Git leaves that file out, the backup file doesn't hold it, and the panel never shows them. They are not encrypted there, because the blog has to use them, so keep `.env` private.

## Where things are

| What | Where |
| --- | --- |
| Posts, pages, images, files, trash | `data/content/` |
| Sign-in, settings, tag descriptions, page views, earlier versions, list of latest emails, search index | `data/inkstead.db` (SQLite) |
| Key or password for posts by email, other options | `.env` |
| Look of the blog: HTML and CSS | `theme/` (shows at the next page load) |
| Look of the admin panel | `admin/` |
| Markdown, code colours, boxes | `src/markdown.js` |
| Public addresses | `src/public.js` |
| Admin addresses | `src/admin.js` |
| Sign-in and passwords | `src/auth.js` |
| Authenticator and recovery codes | `src/mfa.js` |
| Backup and restore | `src/restore.js` |
| Posts by email, and the checks | `src/mail.js`, `src/resend.js`, `src/mail-check.js`, and `cloudflare/` for the Worker |

`data/` is made at the first start and is not part of the repository, so your posts and sign-in stay on your computer. Web addresses such as `/content/images/…` don't depend on where the folder is.

To back up or move everything, stop the blog and copy the one folder `data/`, and the file `.env` if you made one. Stop it first: while it runs, a copy can miss the last changes. The backup button in the panel holds the posts, pages, media and settings, but not the sign-in, `.env`, page views or earlier versions. That file can hold up to 65,000 files and 4 GB; for more, copy the folder.

To bring a blog back, or move it to another computer, use Restore a backup under Settings, Backup and restore. It shows what is in the file before it replaces anything, and saves the blog of now to `data/backups/` first. The sign-in stays as it is.

## Options

Environment variables, or lines in the file `.env` (see `.env.example`): `PORT` (4080), `HOST` (127.0.0.1, this computer only), `DATA_DIR`, `CONTENT_DIR` (`content` inside the data folder), `THEME_DIR`, `MAX_UPLOAD_MB` (50).

## Behind a proxy or tunnel

The blog never redirects between http and https and never needs to know which one a visitor used, so a proxy that reports the wrong one can't cause a redirect loop. The proxy should pass on the visitor's address in `CF-Connecting-IP` or `X-Forwarded-For`; it is used to slow down password guesses.

## Before you put it on the internet

- Use https, through your proxy or tunnel. Then the sign-in cookie is only sent over https.
- Turn on two-step sign-in under Settings, Account.
- Password guesses are limited to 8 wrong tries per visitor and 100 from everyone in 15 minutes. After 100, a new device has to wait until the 15 minutes are over. A device that has signed in during the last year can still sign in, and has 8 tries of its own, so strangers can't lock you out.
- Uploaded pictures and files are public for anyone who knows their address, also while the post is a draft.
- The place, time and camera are taken out of JPEG, PNG, WebP, AVIF and HEIC pictures and MP4 and MOV videos when you upload or email them. Other files stay as they are, and so does everything you put into `data/` by hand. Action cameras can also record the route inside the video itself, and that stays.
- What you paste under Added code runs on every public page and can do what you can do, so only use code you trust. The same goes for HTML in posts, and for a backup file from someone else.
- Keep `data/` and `.env` private, and make backups.

## Versions

Versions are `m.n.p`, starting at 0.1.0. Each new feature or fix raises the last number by one. `n` and `p` are single digits, so 0.1.9 is followed by 0.2.0, and 0.9.9 by 1.0.0. Each commit message starts with the version. Tested versions are under [Releases](https://github.com/marcuz-apl/inkstead/releases).

## Tests

`npm test` starts the real blog with its own empty folders and checks it.

## License

License: MIT. See [LICENSE](LICENSE).

The Inter typeface in the admin panel has its own license, the SIL Open Font License: see [inter-license.txt](admin/assets/inter-license.txt).
