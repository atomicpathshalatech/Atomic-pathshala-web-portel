// Builds the Microsoft Store package (dist/Atomic-Pathshala-Store-<version>.appx).
// Microsoft signs it at certification, so no certificate is needed — but the
// identity must be exactly the one Partner Center shows under
// Product management → Product identity:
//   STORE_IDENTITY_NAME   Package/Identity/Name                 e.g. 12345AtomicPathshala.AtomicPathshala
//   STORE_PUBLISHER       Package/Identity/Publisher            e.g. CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX
//   STORE_PUBLISHER_NAME  Package/Properties/PublisherDisplayName
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const { STORE_IDENTITY_NAME: name, STORE_PUBLISHER: publisher, STORE_PUBLISHER_NAME: display } = process.env;
if (!/^[A-Za-z0-9.-]{3,50}$/.test(name || "") || !/^CN=/.test(publisher || "") || !display) {
  console.error("Set STORE_IDENTITY_NAME, STORE_PUBLISHER (CN=…) and STORE_PUBLISHER_NAME from Partner Center → Product identity.");
  process.exit(1);
}
const cli = createRequire(import.meta.url).resolve("electron-builder/cli.js");
const r = spawnSync(process.execPath, [cli, "--win", "appx", "--x64", "--publish", "never", `-c.appx.identityName=${name}`, `-c.appx.publisher=${publisher}`, `-c.appx.publisherDisplayName=${display}`], { stdio: "inherit" });
process.exit(r.status ?? 1);
