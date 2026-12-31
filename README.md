# Inkstead

A small blog. Posts are Markdown files, SQLite holds the rest, and `/admin` is the panel to write and manage it all.

- Write in the panel with a live preview, paste or drop whole `.md` files, or edit the files by hand.
- Drafts that save themselves, scheduled posts, earlier versions, tags, search, RSS and a trash that gives things back.
- Your own colours, icon, menus, hero picture and CSS, with a preview before you save.
- Two-step sign-in, automatic backups, restore, and page views counted without cookies.
- [Likes and comments](#likes-and-comments) without accounts. A comment is shown after you approve it.
- [Posts by email](#posts-by-email), if you want them.

It is made for one author. There are no members or newsletters.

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

## Run it in Docker

`Dockerfile` makes the image and `docker-compose.yml` runs it. Your posts and keys never get into the image.

**On the machine where you build,** in the Inkstead folder. Copy `.env.example` to `.env` first, unless you have one already:

```
docker build -t inkstead .
docker compose up -d
```

**Build on a computer, run on a NAS:**

1. Look up the processor of the NAS: `uname -m` over SSH prints `x86_64` (Intel or AMD) or `aarch64` (ARM).
2. On the computer, build for that processor and write the image into a file. For ARM, use `linux/arm64`:

   ```
   docker build --platform linux/amd64 -t inkstead .
   docker save -o inkstead.tar inkstead
   ```

3. Make a folder for the blog on the NAS. Copy `inkstead.tar`, `docker-compose.yml` and your `.env` into it.
4. On the NAS, in that folder. The second line shows the numbers for `PUID` and `PGID`; put both in `.env` before you start the blog:

   ```
   mkdir -p data
   id
   docker load -i inkstead.tar
   docker compose up -d
   ```

- **`data/` must exist before the first start** and belong to `PUID` and `PGID`. Otherwise Docker makes it for root, and the blog can't write to it.
- **To take a blog along,** stop it, and copy its whole `data/` into the folder before the first start.
- **The setup code** of a new blog is in `data/setup-code.txt`, and in `docker logs inkstead`.
- **To update,** build, save and load again, then run `docker compose up -d`. `data/` and `.env` stay as they are.
- On a Synology NAS, `docker` may need `sudo` in front.

## Forgotten password or lost phone

Both commands run where the blog runs, so visitors can't use them. Posts, media and settings stay as they are.

| | Directly on the computer, in the Inkstead folder | In a Docker container |
| --- | --- | --- |
| Forgotten password | `npm run reset-password` | `docker exec -it inkstead npm run reset-password` |
| Lost phone, no recovery codes left | `npm run reset-mfa` | `docker exec -it inkstead npm run reset-mfa` |

- **Windows PowerShell** may refuse `npm` because scripts are blocked. Type `npm.cmd` instead, as in `npm.cmd run reset-password`.
- **Docker:** `docker-compose.yml` names the container `inkstead`. If yours has another name, use that one, and keep the container running. On a Synology NAS, put `sudo` in front if Docker asks for permission.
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
commentsOff: true               # posts only: no comments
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

## Likes and comments

Under each post, guests can press Like and write a comment with their name. They need no account.

- **You approve first.** A new comment waits under Comments in the panel, where the menu shows how many are waiting. Nothing is sent to you, so look there now and then.
- **You can answer,** take a comment off the blog again, or delete it. An answer to a waiting comment approves it too. Answers show the name of the author from your profile.
- **Switch them off** for the whole blog under Settings, General settings, Likes and comments, or for one post in the editor, No comments on this post (`commentsOff: true` in the file). They are hidden then, not deleted.
- **Against spam:** a field that only programs fill in, at most two links, 3 comments in 10 minutes and 15 a day from one visitor, and from one connection 60 likes an hour, at most 10 of them for the same post in a day. Text is always shown as text, never as HTML or links.
- **What is stored:** the name, the text and the time of a comment. For likes, the browser of the guest keeps a random mark, and the blog keeps a fingerprint of it. No email address and no IP address is stored. The limits are only in memory.
- **They belong to their post.** They follow it to a new address, into the trash and back, and they are in the backups. Restoring a backup from before version 0.8.0 leaves the comments of now.

A like is not a vote: someone who clears their browser can like again.

## Posts by email

You send an email with one `.md` file and its pictures to an address of the blog, and it becomes a post. The blog only receives emails. It never sends any, not even an answer.

It is off until you fill in the file `.env`. Copy `.env.example` to `.env` in the same folder, unless you have one already, and open it in a text editor. Settings, Advanced, Email posting then shows what is in use and what is still missing.

- **Directly on a computer:** what you save in `.env` works at once, without a restart.
- **With `docker-compose.yml`:** put `.env` beside that file, and run `docker compose up -d` after each change.

### Choose one of three ways

| | Resend | Gmail | Cloudflare |
| --- | --- | --- | --- |
| What you need | A free account | A second Gmail address with 2-Step Verification | Your own domain at Cloudflare, and the blog on the internet with https |
| Work to set up | Little | Little | More: a key, a Worker and a rule |
| How an email gets in | The blog collects it, every 5 minutes or less often | The same | Cloudflare hands it over within moments |
| The blog must reach | `api.resend.com` and `cdn.resend.app` | `imap.gmail.com`, port 993 | Nothing. Cloudflare must reach the blog |
| While the blog is off | Resend keeps the email for 30 days (free plan) | It stays in the mailbox | Nobody keeps it. The sender's mail server tries again for a while, and tells you if it gives up |

- **Resend** is the quickest to start with, unless your network blocks `cdn.resend.app`.
- **Gmail** is just as short, and good when Resend is blocked.
- **Cloudflare** suits a blog that is already behind a Cloudflare Tunnel.

### Two lines that all three need

| Line in `.env` | What |
| --- | --- |
| `POST_SENDER` | The address you send from. Emails from any other are refused |
| `POST_SECRET` | A secret word of your own for the subject: at least 10 characters, no spaces and no `#` |

They decide who may post. The key or password in the next part is something else: it lets the blog open the mailbox to collect what came in, or proves that an email really comes from your Worker. It is needed although the blog never sends anything.

### With Resend

| Line in `.env` | What |
| --- | --- |
| `RESEND_API_KEY` | The key that opens the account. It starts with `re_` |
| `RESEND_ADDRESS` | The address you send your posts to. Emails to other addresses in the account are left alone. Empty: every address counts |

1. Make an account at [Resend](https://resend.com) only for the blog, because the key opens everything in it. The free plan takes 100 emails a day, and you need no domain.
2. Open [Emails, Receiving](https://resend.com/emails/receiving), press the three dots and choose Receiving address. It looks like `<anything>@abc123.resend.app`. Put any name you like in the place of `<anything>`, without the `<` and `>`, for example `post@abc123.resend.app`.
3. Make a key under [API keys](https://resend.com/api-keys). Choose Full access: Sending access can't read emails, and there is nothing in between.
   Resend shows the whole key only once, so copy it right away.
4. Fill in `.env`. With made-up values it looks like this:

   ```
   POST_SENDER=you@example.org
   POST_SECRET=quiet-river-9
   RESEND_API_KEY=re_AbCd1234_xxxxxxxxxxxxxxxxxxxx
   RESEND_ADDRESS=post@abc123.resend.app
   ```

5. Open Settings, Advanced, Email posting. It says On and Collected from Resend. Press Test connection. Before the first email it can only try the key; after that it tries a download too.
6. [Send a post](#sending-a-post) to the address in `RESEND_ADDRESS`, and press Check now. The email is in Resend under Emails, Receiving first, and then under Latest emails in the panel.

**If the panel says that the emails can't be downloaded,** something on the network of the blog blocks `cdn.resend.app`, such as the security feature of a router or internet provider, or a virus scanner. Allow that address there. Every device at home has the same block, a NAS too. A tunnel doesn't help, because it only brings visitors in, while this download goes out from the blog. If you can't allow it for good, use one of the other two ways.

### With Gmail

| Line in `.env` | What |
| --- | --- |
| `GMAIL_ADDRESS` | The address of the blog's own mailbox. You send your posts to it |
| `GMAIL_APP_PASSWORD` | Its app password: 16 letters, with or without the spaces |

1. Make a new Gmail address only for the blog. Don't use your own, because an app password opens the whole mailbox.
2. In that new account, turn on [2-Step Verification](https://myaccount.google.com/security). Without it, Google offers no app passwords.
3. Make an [app password](https://myaccount.google.com/apppasswords) there. Google shows it only once.
4. Fill in `.env`. Take away the `#` in front of the two Gmail lines. Leave `RESEND_API_KEY` empty, because Resend goes first if both are filled in. `POST_SENDER` is your own address, not the new one:

   ```
   POST_SENDER=you@example.org
   POST_SECRET=quiet-river-9
   RESEND_API_KEY=
   RESEND_ADDRESS=
   GMAIL_ADDRESS=my-new-blog@gmail.com
   GMAIL_APP_PASSWORD=abcd efgh ijkl mnop
   ```

5. Open Settings, Advanced, Email posting. It says On and Collected from Gmail. Press Test connection. It tells how many emails are in the inbox.
6. [Send a post](#sending-a-post) from your own address to the new one, and press Check now. It is under Latest emails in the panel.

The blog only looks in the inbox, not in the Spam folder.

Another mailbox works too if it has IMAP with a password. Fill in the two Gmail lines with its address and password, and add `MAILBOX_SERVER` (such as `imap.example.org`), `MAILBOX_PORT` if it isn't 993, and `MAILBOX_CHECKER` (see [What keeps others out](#what-keeps-others-out)). Outlook.com and Hotmail don't work, since Microsoft no longer allows a password for this.

### With your own domain at Cloudflare

| Line in `.env` | What |
| --- | --- |
| `CLOUDFLARE_EMAIL_KEY` | A long random key that you make yourself, at least 32 letters and numbers |

```
Your email -> Cloudflare Email Routing -> a small Worker -> https://blog.example.org/api/email
```

**[From a NAS to the first post, with Cloudflare](docs/cloudflare-setup.md)** goes through everything from the start: the container, the tunnel, the Worker, and the errors that can come up. In short:

You need two things first:

- **The blog on the internet with https.** With a Cloudflare Tunnel, make a public hostname such as `blog.example.org` that points to the blog: `http://inkstead:4080` if the tunnel is a container on the same Docker network, or else the address of the machine with port 4080.
- **Email Routing for your domain.** If it isn't on yet, choose Onboard Domain under Compute, Email Service, Email Routing. It adds mail records (MX) to the domain, so don't do this for a domain whose mail is somewhere else.

The blog and the Worker share one key, so nobody else can hand in emails.

1. **Make the key,** on any computer. It doesn't come from Cloudflare. Either command prints 64 letters and numbers:

   ```
   openssl rand -hex 32
   ```
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

2. **Give it to the blog** in `.env`. Take away the `#` in front of the line. Resend and Gmail can stay empty:

   ```
   POST_SENDER=you@example.org
   POST_SECRET=quiet-river-9
   CLOUDFLARE_EMAIL_KEY=the 64 letters and numbers of step 1
   ```

   Settings, Advanced, Email posting now says On, and that Cloudflare hands over new emails right away.
3. **Check that the blog can be reached,** with your own web address. On Windows, write `curl.exe` and `NUL` instead of `curl` and `/dev/null`:

   ```
   curl -s -o /dev/null -w "%{http_code}" -X POST https://blog.example.org/api/email
   ```

   It must print 401: the blog is there, and asks for the key. 404 means that the blog has no key yet. 403 usually means that something at Cloudflare stands before the blog. If that is Cloudflare Access, add a Bypass policy for `/api/email`; the key protects it.
4. **Install the Worker** from the folder `cloudflare` of this project, on a computer with Node.js:

   ```
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put BLOG_URL
   npx wrangler secret put EMAIL_KEY
   ```

   - `login` opens the browser, where you allow it for your Cloudflare account. The first time, `npx` asks whether it may fetch the tool `wrangler`.
   - `deploy` puts the Worker `inkstead-email` into your account.
   - `secret put BLOG_URL` asks for a value: the web address of the blog, such as `https://blog.example.org`.
   - `secret put EMAIL_KEY` asks for the same key as in step 2. It isn't shown while you paste it.
5. **Send the emails to it.** In the Cloudflare dashboard, open Compute, Email Service, Email Routing, Routing Rules. Edit the rule of the one address that you want to post to, or make one. Choose the action Send to a Worker, and the Worker `inkstead-email`. Leave the rules of your other addresses as they are.
6. **[Send a post](#sending-a-post)** to that address. Within moments it is under Latest emails in the panel. There is nothing to collect, so Check now, Test connection and the time between checks aren't there for this way.

When the blog is off, the Worker fails, and Cloudflare [asks the sender's mail server](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/#error-handling) to try again later. The reasons are in the logs of the Worker in the dashboard.

### Change from one way to another

`POST_SENDER`, `POST_SECRET` and your choices in the panel stay the same. Only the address you send to is another one. Posts that are already there don't change.

- **From Resend to Gmail:** empty `RESEND_API_KEY`, and fill in the two Gmail lines.
- **From Gmail or Resend to Cloudflare:** Cloudflare works beside either of them, so you can try it first. Follow the steps above and leave the old lines as they are. When a post has come in through Cloudflare, empty `GMAIL_ADDRESS` and `GMAIL_APP_PASSWORD`, or `RESEND_API_KEY`. Then delete the app password at Google, or the key at Resend.
- **Back again:** fill in the old lines again.

### Sending a post

```
To:       the address of the blog
Subject:  your-secret-word My first post
Attached: my-first-post.md, photo.jpg
```

The secret word is the first or the last word of the subject, and is taken out. The title comes from the `.md` file, or else from the subject. A picture that the text names by its file name is put in that place. Pictures that the text doesn't name go into the post too: the first becomes the main image if the post has none, and the others are added at the end. What you write in the email itself isn't used.

Under Settings, Advanced, Email posting you choose:

- **Whether it publishes them:** normally an email becomes a draft. With Publish automatically it is public as soon as the blog has it, and its date is the time you sent the email, even if the file gives another date. A file with `draft: true` at the top stays a draft.
- **How often the blog checks for new emails** (Resend and Gmail): from every 5 minutes to once a day, while it is running. After a problem it tries again every five minutes. Check now looks right away. The first time, it also takes emails of the last 24 hours.

### When a post doesn't show up

Look at Settings, Advanced, Email posting first. The box at the top names a problem with the connection, and Latest emails says why an email was refused.

| What you see | What to do |
| --- | --- |
| Off, or Not finished yet | A line in `.env` is missing or wrong. The list says which one. In a container, run `docker compose up -d` after a change |
| This isn't your address | The email came from another address than `POST_SENDER`. In Gmail, look at the From line: you may have a second address there |
| The secret word is missing, or it isn't right | It must be the first or last word of the subject, exactly as in `POST_SECRET`. Capital letters don't matter |
| There is no .md file attached | Attach the file itself. A link to it, or its text in the email, doesn't count |
| The sender could not be proved to be real | The mail service of your address doesn't sign its emails for your domain (DKIM or DMARC). Send from another address, such as Gmail |
| Resend: this key can only send emails | Make a new key with Full access |
| Resend: the emails themselves can't be downloaded | Allow `cdn.resend.app` on the network of the blog, or use Gmail or Cloudflare |
| Gmail: refused the address or password | It needs an app password of the new account, not the normal password. The blog asks again when the line in `.env` changes |
| Gmail: nothing is listed | Look in the Spam folder of the new mailbox. Drag the email to the inbox, and press Check now |
| Cloudflare: nothing is listed | Look at the logs of the Worker `inkstead-email` in the dashboard. 401: the two keys aren't the same. 404: the blog has no key. 403: something stands before the blog, see step 3. If the log is empty, the rule doesn't send the emails to the Worker |

A refused email isn't looked at again. Put it right and send it once more. The same email makes one post at most, so nothing appears twice.

### What keeps others out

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
| Sign-in, settings, comments, likes, tag descriptions, page views, earlier versions, list of latest emails, search index | `data/inkstead.db` (SQLite) |
| Key or password for posts by email, other options | `.env` |
| Look of the blog: HTML and CSS | `theme/` (shows at the next page load) |
| Look of the admin panel | `admin/` |
| Markdown, code colours, boxes | `src/markdown.js` |
| Public addresses | `src/public.js` |
| Admin addresses | `src/admin.js` |
| Likes and comments | `src/comments.js`, `theme/talk.njk` |
| Sign-in and passwords | `src/auth.js` |
| Authenticator and recovery codes | `src/mfa.js` |
| Backup and restore, automatic backups | `src/restore.js`, `src/backup.js` |
| Automatic backups, and those made before a restore | `data/backups/` |
| Posts by email, and the checks | `src/mail.js`, `src/resend.js`, `src/mail-check.js`, and `cloudflare/` for the Worker |

`data/` is made at the first start and is not part of the repository, so your posts and sign-in stay on your computer. Web addresses such as `/content/images/…` don't depend on where the folder is.

To back up or move everything, stop the blog and copy the one folder `data/`, and the file `.env` if you made one. Stop it first: while it runs, a copy can miss the last changes. The backup button in the panel holds the posts, pages, media, comments, likes and settings, but not the sign-in, `.env`, page views or earlier versions. That file can hold up to 65,000 files and 4 GB; for more, copy the folder.

**Automatic backups** are on from the start: one every night at 03:00 by the clock of the blog's time zone, and the last 7 are kept. Under Settings, Backup and restore you choose every day, every week or never, the hour, and how many to keep. Each can be downloaded or restored there, and Back up now makes one right away.

- They hold the same as the backup button: posts, pages, media, comments, likes and settings.
- No new file is made when nothing has changed. A backup that was missed while the blog was off is made when it runs again.
- Each one is read back before it counts. If something goes wrong, the panel says what, and the blog tries again an hour later.
- **They are in `data/backups/`, on the same disk as the blog.** They help after a mistake, not when the disk fails. Let your NAS or another program copy that folder to a second place too.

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

The version of a running blog is in the header of every page, after the name, and at the bottom of the menu in the panel. To take it off the public pages, remove `<small class="version">…</small>` from `theme/base.njk`.

Versions are `m.n.p`, starting at 0.1.0. Each new feature or fix raises the last number by one. `n` and `p` are single digits, so 0.1.9 is followed by 0.2.0, and 0.9.9 by 1.0.0. Each commit message starts with the version. Tested versions are under [Releases](https://github.com/marcuz-apl/inkstead/releases).

## Tests

`npm test` starts the real blog with its own empty folders and checks it.

## License

License: MIT. See [LICENSE](LICENSE).

The Inter typeface in the admin panel has its own license, the SIL Open Font License: see [inter-license.txt](admin/assets/inter-license.txt).
