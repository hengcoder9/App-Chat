import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { requireActiveUser } from "@/lib/billing";
import { requireDeployEnv } from "@/lib/deploy-env";
import { usingBlob } from "@/lib/files";
import { INCOMING_PATH, MAX_UPLOAD_BYTES } from "@/lib/uploads";
import { getLang, trs } from "@/lib/i18n/server-lang";
import { trPlatform } from "@/lib/i18n/platform";
import { inbox } from "@/lib/i18n/inbox";

export const dynamic = "force-dynamic";

/**
 * Gives the browser a short-lived token to upload one file straight to Blob storage (Vercel
 * turns away request bodies over 4.5 MB). The browser then sends the message with the file's
 * pathname (POST /api/conversations/<id>/messages), and the server forwards it to the platform.
 * The browser uploads with access "private"; signed-in users only (proxy.ts checks the cookie too).
 */
export async function POST(req: Request) {
  if (!usingBlob()) {
    // On Vercel this means the Blob token is missing: say so rather than "use the form".
    try {
      requireDeployEnv("BLOB_READ_WRITE_TOKEN");
    } catch (e) {
      return Response.json({ error: trPlatform(await getLang(), (e as Error).message) }, { status: 500 });
    }
    return Response.json({ error: await trs(inbox.srv_useMessageForm) }, { status: 400 });
  }
  const body = (await req.json().catch(() => null)) as HandleUploadBody | null;
  if (!body) return Response.json({ error: "Bad upload request" }, { status: 400 });
  try {
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        const auth = await requireActiveUser();
        if (auth instanceof Response) throw new Error(auth.status === 402 ? "Your plan has ended." : "Not signed in");
        if (!INCOMING_PATH.test(pathname)) throw new Error(await trs(inbox.srv_uploadOnlyForSending));
        // ttlDays: an upload that is never sent (tab closed, network lost) is deleted by Blob itself.
        return { maximumSizeInBytes: MAX_UPLOAD_BYTES, addRandomSuffix: true, ttlDays: 1 };
      },
    });
    return Response.json(result);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
