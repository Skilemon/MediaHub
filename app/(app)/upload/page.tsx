import { getConfig } from "@/lib/config";
import { UploadClient } from "./upload-client";

export const dynamic = "force-dynamic";

export default function UploadPage() {
  const cfg = getConfig();
  return (
    <UploadClient
      maxImageSize={cfg.upload.maxImageSize}
      maxVideoSize={cfg.upload.maxVideoSize}
      concurrency={cfg.upload.clientConcurrency}
    />
  );
}
