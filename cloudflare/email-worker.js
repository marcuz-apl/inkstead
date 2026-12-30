// A Cloudflare Worker that hands the emails of one address over to the blog. The steps are in README.md, under
// "With your own domain at Cloudflare". It needs two values: BLOG_URL, the web address of the blog, and EMAIL_KEY, the same
// key as CLOUDFLARE_EMAIL_KEY of the blog. It decides nothing about an email: the blog does that.
export default {
  async email(message, env) {
    const to = new URL("/api/email", env.BLOG_URL);
    if (to.protocol !== "https:") throw new Error("BLOG_URL must start with https://");
    const res = await fetch(to, {
      method: "POST",
      headers: { authorization: `Bearer ${env.EMAIL_KEY}`, "content-type": "message/rfc822" },
      body: message.raw,
      redirect: "manual", // so the key never goes to another address
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 202) return;
    // An error tells Cloudflare to answer "not now", so the mail server of the sender tries again later.
    throw new Error(`The blog answered ${res.status} instead of 202: ${{ 401: "EMAIL_KEY isn't the key of the blog", 404: "email posting through Cloudflare is off there" }[res.status] || "it is offline, or something stands before it"}.`);
  },
};
