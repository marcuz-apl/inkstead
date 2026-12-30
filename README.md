# Inkstead

A small blog. Posts are Markdown files, SQLite holds the rest, and `/admin` is the panel to write and manage it all.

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

## Forgotten password or lost phone

Both commands run where the blog runs, so visitors can't use them. Posts, media and settings stay as they are.

| | Directly on the computer, in the Inkstead folder | In a Docker container |
| --- | --- | --- |
| Forgotten password | `npm run reset-password` | `docker exec -it inkstead npm run reset-password` |
| Lost phone, no recovery codes left | `npm run reset-mfa` | `docker exec -it inkstead npm run reset-mfa` |

- **Windows PowerShell** may refuse `npm` because scripts are blocked. Type `npm.cmd` instead, as in `npm.cmd run reset-password`.
- **Docker:** Inkstead has no Docker setup of its own yet, so this is for a container you made yourself. Replace `inkstead` with the name of your container, which `docker ps` shows, and keep the container running. On a Synology NAS, put `sudo` in front if Docker asks for permission.
- **Keep `data/` outside the container**, as a volume or a mounted folder. Otherwise your posts and sign-in are lost when the container is replaced.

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

You send an email to the blog, with one `.md` file and the pictures it uses, and it becomes a draft. The blog only receives emails. It never sends any, not even an answer. This is off until you set it up in one of two ways.

### With Resend (recommended)

[Resend](https://resend.com) gives you an address that receives emails, so you need no mailbox and no domain. The free plan takes 100 emails a day.

1. Make a Resend account only for the blog. The key below opens everything in the account.
2. Find your address under [Emails, Receiving](https://resend.com/emails/receiving): three dots, Receiving address. Any name in front of it works, such as `post@abc123.resend.app`.
3. Make a key under [API keys](https://resend.com/api-keys). It needs Full access, because Sending access can't read emails and there is nothing in between.
4. Copy `.env.example` to `.env` in the same folder, and fill in these four lines:

| Line | What |
| --- | --- |
| `RESEND_API_KEY` | The key |
| `RESEND_ADDRESS` | The address you send your posts to. Emails to other addresses in the account are left alone. Empty: every address counts |
| `POST_SENDER` | Your own address, the one you send from |
| `POST_SECRET` | A secret word: at least 10 characters, no spaces and no `#` |

These lines work as soon as the file is saved, without a restart. Settings, Advanced, Email posting shows whether anything is missing and has a Test connection button. In a container, set them as environment variables instead.

The blog asks Resend for new emails, so it needs no public address of its own. The first time, it also takes emails of the last 24 hours. Resend keeps emails for 30 days on the free plan, so nothing is lost while the blog is off for a while. With a key in `.env`, a mailbox set up in the panel isn't used.

### With a mailbox instead

1. Make a mailbox only for the blog. It needs IMAP and a password that works there. For Gmail: turn on 2-Step Verification in the new account and make an [app password](https://support.google.com/accounts/answer/185833). Outlook.com and Hotmail addresses don't work, since Microsoft no longer allows a password for this.
2. Enter the mail server (`imap.gmail.com`), the user name and that password, and press Test connection.
3. Enter the address you send from, and a secret word. Switch it on and save.

### Sending a post

Put the secret word first or last in the subject. Attach one `.md` file, and the pictures it uses. The blog looks for new emails every five minutes, while it is running. The email becomes a draft. "Publish at once" is a separate choice in the panel.

What keeps others out:

- The connection is always encrypted, and Resend or the mail server has to prove its name.
- Only your address is accepted, and only when Resend or the mail server confirms that it is real (DMARC or DKIM). Without a clear answer, the email is refused. A From line alone proves nothing. For a mail server other than Gmail or Fastmail, the blog has to know the name under which it writes this down: send yourself one email, and the list of refused emails shows that name. Enter it only if you recognise it.
- The secret word must be right. It is taken out of the subject.
- Pictures are recognised by what is in them, and SVG files are left out. HTML in the text is shown as text until you press Allow HTML in the editor (the line `html: false` in the file).
- An email makes at most one post and never replaces one. The limits are 25 MB for each email, 1 MB for its text and 20 posts a day.
- Refused emails get no answer, but are listed in the panel. Resend and the mailbox are only read, so nothing there changes.

With Resend, the key and the secret word are only in `.env`, which Git leaves out and the backup file doesn't hold. The password and secret word for a mailbox are in `data/inkstead.db`, never shown again and not in the backup file. They are not encrypted there, because the blog has to use them, so keep `.env` and `data/` private.

## Where things are

| What | Where |
| --- | --- |
| Posts, pages, images, files, trash | `data/content/` |
| Sign-in, settings, tag descriptions, page views, earlier versions, search index | `data/inkstead.db` (SQLite) |
| Look of the blog: HTML and CSS | `theme/` (shows at the next page load) |
| Look of the admin panel | `admin/` |
| Markdown, code colours, boxes | `src/markdown.js` |
| Public addresses | `src/public.js` |
| Admin addresses | `src/admin.js` |
| Sign-in and passwords | `src/auth.js` |
| Authenticator and recovery codes | `src/mfa.js` |
| Backup and restore | `src/restore.js` |
| Posts by email, and the checks | `src/mail.js`, `src/resend.js`, `src/mail-check.js` |

`data/` is made at the first start and is not part of the repository, so your posts and sign-in stay on your computer. Web addresses such as `/content/images/…` don't depend on where the folder is.

To back up or move everything, stop the blog and copy the one folder `data/`, and the file `.env` if you made one. Stop it first: while it runs, a copy can miss the last changes. The backup button in the panel holds the posts, pages, media and settings, but not the sign-in, the mailbox for email posting, page views or earlier versions.

To bring a blog back, or move it to another computer, use Restore a backup under Settings, Backup and restore. It shows what is in the file before it replaces anything, and saves the blog of now to `data/backups/` first. The sign-in stays as it is.

## Options

Environment variables, or lines in the file `.env` (see `.env.example`): `PORT` (4080), `HOST` (127.0.0.1, this computer only), `DATA_DIR`, `CONTENT_DIR` (`content` inside the data folder), `THEME_DIR`, `MAX_UPLOAD_MB` (50).

## Behind a proxy or tunnel

The blog never redirects between http and https and never needs to know which one a visitor used, so a proxy that reports the wrong one can't cause a redirect loop. The proxy should pass on the visitor's address in `CF-Connecting-IP` or `X-Forwarded-For`; it is used to slow down password guesses.

## Versions

Versions are `m.n.p`, starting at 0.1.0. Each new feature or fix raises the last number by one. `n` and `p` are single digits, so 0.1.9 is followed by 0.2.0, and 0.9.9 by 1.0.0. Each commit message starts with the version.

## Tests

`npm test` starts the real blog with its own empty folders and checks it.

## License

License: MIT. See [LICENSE](LICENSE).

The Inter typeface in the admin panel has its own license, the SIL Open Font License: see [inter-license.txt](admin/assets/inter-license.txt).
