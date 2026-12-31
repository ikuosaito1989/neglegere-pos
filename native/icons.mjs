// Resize existing POS artwork for the generated Xcode and Android asset slots.
import sharp from "sharp";
import { globSync } from "node:fs";
const icons = "native/ios/App/App/Assets.xcassets";
await sharp("public/512.png")
  .resize(1024)
  .png()
  .toFile(icons + "/AppIcon.appiconset/AppIcon-512@2x.png");
for (const file of globSync("native/android/app/src/main/res/mipmap-*/*.png")) {
  const { width } = await sharp(file).metadata();
  await sharp(
    file.includes("foreground") ? "public/maskable-512.png" : "public/512.png",
  )
    .resize(width)
    .png()
    .toFile(file);
}
for (const file of [
  ...globSync("native/android/app/src/main/res/drawable*/splash.png"),
  ...globSync(icons + "/Splash.imageset/*.png"),
]) {
  const { width, height } = await sharp(file).metadata();
  const size = Math.round(Math.min(width, height) * 0.18);
  const input = await sharp("public/pos-logo.webp")
    .resize(size, size, { fit: "inside" })
    .png()
    .toBuffer();
  await sharp({ create: { width, height, channels: 3, background: "#faf8f3" } })
    .composite([{ input }])
    .png()
    .toFile(file);
}
