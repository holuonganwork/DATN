import type { CredentialPackage } from "../domain";

export const downloadBlobFile = (fileName: string, blob: Blob): void => {
  if (typeof document === "undefined") return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
};

export const downloadCredentialPackageJson = (
  code: string,
  pkg: CredentialPackage,
): void => {
  const content = JSON.stringify(pkg, null, 2);
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  downloadBlobFile(`${code.toLowerCase()}-package.json`, blob);
};
