import fs from "node:fs";
import path from "node:path";

const TOKEN = process.env.EXPO_TOKEN;
if (!TOKEN) {
  console.error("EXPO_TOKEN not set");
  process.exit(1);
}

const PROJECT_FULL_NAME = "@academy123456/sea-chat-mobile";
const APP_ID = "com.sea.chatsupport";

const query = `
  query AndroidCreds($fullName: String!, $appId: String!) {
    app {
      byFullName(fullName: $fullName) {
        id
        slug
        fullName
        androidAppCredentials(filter: { applicationIdentifier: $appId, legacyOnly: false }) {
          id
          applicationIdentifier
          androidAppBuildCredentialsList {
            id
            isDefault
            name
            androidKeystore {
              id
              type
              keystore
              keystorePassword
              keyAlias
              keyPassword
              md5CertificateFingerprint
              sha1CertificateFingerprint
              sha256CertificateFingerprint
              createdAt
              updatedAt
            }
          }
        }
      }
    }
  }
`;

const res = await fetch("https://api.expo.dev/graphql", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${TOKEN}`,
    "expo-session": "",
  },
  body: JSON.stringify({
    query,
    variables: { fullName: PROJECT_FULL_NAME, appId: APP_ID },
  }),
});

const json = await res.json();
if (json.errors) {
  console.error("GraphQL errors:", JSON.stringify(json.errors, null, 2));
  process.exit(1);
}

const appCredsArr = json.data?.app?.byFullName?.androidAppCredentials ?? [];
const credsList = appCredsArr[0]?.androidAppBuildCredentialsList ?? [];
if (credsList.length === 0) {
  console.error("No build credentials found.");
  console.error("Full response:", JSON.stringify(json, null, 2));
  process.exit(1);
}

const def = credsList.find((c) => c.isDefault) ?? credsList[0];
const ks = def.androidKeystore;
if (!ks) {
  console.error("No keystore on default build credentials:", def);
  process.exit(1);
}

const outDir = path.resolve(process.cwd(), "release");
fs.mkdirSync(outDir, { recursive: true });

const ext = (ks.type ?? "jks").toLowerCase().includes("pkcs") ? "p12" : "jks";
const ksPath = path.join(outDir, `sea-chat-upload-keystore.${ext}`);
fs.writeFileSync(ksPath, Buffer.from(ks.keystore, "base64"));

const credsTxt = `SEA CHAT APP — Android signing credentials
============================================

Package name:        ${APP_ID}
Build credentials:   ${def.name} (${def.id})
Keystore type:       ${ks.type}
Keystore file:       ${path.basename(ksPath)}

Key alias:           ${ks.keyAlias}
Key password:        ${ks.keyPassword}
Keystore password:   ${ks.keystorePassword}

SHA-1 fingerprint:   ${ks.sha1CertificateFingerprint}
SHA-256 fingerprint: ${ks.sha256CertificateFingerprint}
MD5 fingerprint:     ${ks.md5CertificateFingerprint}

Created:             ${ks.createdAt}
Updated:             ${ks.updatedAt}

⚠️  Treat this file like a password. Anyone holding this keystore + the
   passwords above can sign updates impersonating your app on Play Store.
   Store it in a password manager or offline encrypted backup.
`;

const credsPath = path.join(outDir, "sea-chat-credentials.txt");
fs.writeFileSync(credsPath, credsTxt);

console.log("✓ Keystore written to:", ksPath);
console.log("✓ Credentials written to:", credsPath);
console.log("Keystore size:", fs.statSync(ksPath).size, "bytes");
