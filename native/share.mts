import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share, type ShareOptions } from "@capacitor/share";
import { withLoading } from "../lib/loading";

let sharing = false;
async function present(options: ShareOptions) {
  try {
    await Share.share(options);
  } catch (error) {
    if (!(
      error instanceof Error &&
      /^Share cancelle?d|^Share canceled|^Share dismissed/i.test(error.message)
    ))
      throw error;
  }
}
export const shareText = (text: string) => present({ text });
const directory = Directory.Cache;
export async function shareFile(blob: Blob, name: string) {
  if (sharing) return;
  sharing = true;
  try {
    const path =
      "pos-exports/" +
      crypto.randomUUID() +
      "/" +
      name.replace(/[\\/\x00-\x1f]/g, "_");
    const uri = await withLoading("ファイルを準備中…", async () => {
      // Bound each bridge message, including large photo backups.
      const chunk = 384 * 1024;
      for (let offset = 0; offset < blob.size; offset += chunk) {
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(reader.error);
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.readAsDataURL(blob.slice(offset, offset + chunk));
        });
        if (offset === 0)
          await Filesystem.writeFile({
            directory,
            path,
            data,
            recursive: true,
          });
        else await Filesystem.appendFile({ directory, path, data });
      }
      return (await Filesystem.getUri({ directory, path })).uri;
    });
    await present({ files: [uri], dialogTitle: "保存・共有・印刷" });
  } finally {
    sharing = false;
  }
}
// Android recipients may open a URI after the chooser returns.
export async function expireExports() {
  const path = "pos-exports";
  const { files } = await Filesystem.readdir({ directory, path });
  for (const file of files) {
    if (
      file.type === "directory" &&
      file.mtime < Date.now() - 86400000 &&
      /^[a-f0-9-]{36}$/.test(file.name)
    )
      await Filesystem.rmdir({
        directory,
        path: path + "/" + file.name,
        recursive: true,
      });
  }
}
