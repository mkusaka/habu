import { cleanUrl } from "@/lib/url-cleaner";
import { z } from "zod";
import { defineHandler } from "@/server/context";

const sharedText = z.string().catch("");

const ShareFormSchema = z.object({ url: sharedText, title: sharedText, text: sharedText });

// Web Share Target sends data as application/x-www-form-urlencoded
export const POST = defineHandler({ form: ShareFormSchema })((c, { form }) => {
  try {
    let { url, text } = form;
    const { title } = form;

    // Sometimes the URL comes in the 'text' field instead of 'url'
    if (!url && text) {
      try {
        new URL(text);
        url = text;
        text = "";
      } catch {
        // text is not a URL, keep it as is
      }
    }

    // Clean tracking parameters from URL
    if (url) {
      url = cleanUrl(url);
    }

    // Redirect to the root page with query params
    const shareUrl = new URL("/?ac=true", c.req.url);
    if (url) shareUrl.searchParams.set("url", url);
    if (title) shareUrl.searchParams.set("title", title);
    if (text) shareUrl.searchParams.set("text", text);

    return Response.redirect(shareUrl.toString(), 303);
  } catch (error) {
    console.error("Share POST error:", error);
    return Response.redirect(new URL("/?ac=true", c.req.url).toString(), 303);
  }
});
