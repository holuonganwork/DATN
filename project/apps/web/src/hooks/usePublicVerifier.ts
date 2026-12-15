import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { NavigateFunction } from "react-router-dom";
import {
  PUBLIC_ROUTES,
  validateCredentialPackage,
  verifyCodeRoute,
  type Credential,
  type CredentialPackage,
  type NoticeBanner,
  type VerificationReport,
  type VerifierMode,
} from "../domain";
import {
  ApiError,
  buildVerifyUrl,
  computeFileSha256Hex,
  copyTextToClipboard,
  downloadBlobFile,
  downloadCredentialPackageJson,
  downloadCredentialPdf,
  getCredentialPackage,
  shortHash,
  verifyByCode,
  verifyPackage,
} from "../services";

interface UsePublicVerifierOptions {
  isVerifyRoute: boolean;
  routeVerifyCode: string | null;
  navigate: NavigateFunction;
  showNotice: (tone: NoticeBanner["tone"], message: string) => void;
}

export function usePublicVerifier({
  isVerifyRoute,
  routeVerifyCode,
  navigate,
  showNotice,
}: UsePublicVerifierOptions) {
  const inspectorTimerRef = useRef<number | null>(null);
  const verifySeqRef = useRef<number>(0);
  const lastRouteCodeRef = useRef<string | null>(null);

  const [headerQuickCode, setHeaderQuickCode] = useState<string>("");
  const [verifierMode, setVerifierMode] = useState<VerifierMode>("lookup");
  const [lookupCode, setLookupCode] = useState<string>("");
  const [activePackage, setActivePackage] = useState<CredentialPackage | null>(null);
  const [inspectorJsonText, setInspectorJsonText] = useState<string>("");
  const [jsonParseError, setJsonParseError] = useState<string | null>(null);
  const [inspectorDirty, setInspectorDirty] = useState<boolean>(false);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadedFileHash, setUploadedFileHash] = useState<string | undefined>(undefined);
  const [verificationReport, setVerificationReport] = useState<VerificationReport | null>(null);

  useEffect(() => {
    return () => {
      if (inspectorTimerRef.current !== null) {
        window.clearTimeout(inspectorTimerRef.current);
      }
    };
  }, []);

  async function verifyPackageNow(
    pkg: CredentialPackage,
    expectedSeq: number,
    pdfSha256Override?: string,
  ): Promise<void> {
    setIsVerifying(true);
    setVerificationError(null);
    setVerificationReport(null);
    try {
      const report = await verifyPackage(pkg, pdfSha256Override);
      if (expectedSeq !== verifySeqRef.current) return;
      setInspectorDirty(false);
      setVerificationReport({
        result: report.result,
        checks: report.checks,
        verifiedAt: report.verifiedAt,
      });
    } catch (error) {
      if (expectedSeq !== verifySeqRef.current) return;
      const message =
        error instanceof Error ? error.message : "Không thể xác thực gói chứng chỉ qua Backend.";
      setVerificationReport(null);
      setVerificationError(message);
      showNotice("danger", message);
    } finally {
      if (expectedSeq === verifySeqRef.current) {
        setIsVerifying(false);
      }
    }
  }

  async function handleCodeSearch(codeInput: string): Promise<void> {
    const seq = ++verifySeqRef.current;
    const normalized = codeInput.trim().toUpperCase();
    setLookupCode(normalized);
    setJsonParseError(null);
    setInspectorDirty(false);
    setVerificationError(null);
    setVerificationReport(null);
    setUploadedFileName(null);
    setUploadedFileHash(undefined);
    if (!normalized) {
      setActivePackage(null);
      setInspectorJsonText("");
      setIsVerifying(false);
      return;
    }

    setIsVerifying(true);
    try {
      const res = await verifyByCode(normalized);
      if (seq !== verifySeqRef.current) return;
      setActivePackage(res.package);
      setInspectorJsonText(JSON.stringify(res.package, null, 2));
      setVerificationReport({
        result: res.verification.result,
        checks: res.verification.checks,
        verifiedAt: res.verification.verifiedAt,
        credential: res.credential,
      });
    } catch (error) {
      if (seq !== verifySeqRef.current) return;
      if (error instanceof ApiError && error.code === "NOT_FOUND") {
        setActivePackage(null);
        setInspectorJsonText("");
        setVerificationReport({
          result: "NOT_FOUND",
          checks: [],
          verifiedAt: new Date().toISOString(),
        });
        return;
      }
      const message =
        error instanceof Error ? error.message : "Không thể tra cứu mã chứng chỉ trên Backend.";
      setActivePackage(null);
      setVerificationReport(null);
      setVerificationError(message);
      showNotice("danger", message);
    } finally {
      if (seq === verifySeqRef.current) {
        setIsVerifying(false);
      }
    }
  }

  useEffect(() => {
    if (!isVerifyRoute) {
      lastRouteCodeRef.current = null;
      return;
    }
    if (routeVerifyCode) {
      if (lastRouteCodeRef.current !== routeVerifyCode) {
        lastRouteCodeRef.current = routeVerifyCode;
        void handleCodeSearch(routeVerifyCode);
      }
      return;
    }
    if (lastRouteCodeRef.current !== null) {
      lastRouteCodeRef.current = null;
      void handleCodeSearch("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVerifyRoute, routeVerifyCode]);

  function navigateToVerifyCode(codeInput: string) {
    const normalized = codeInput.trim().toUpperCase();
    if (!normalized) {
      if (isVerifyRoute) {
        lastRouteCodeRef.current = null;
        void handleCodeSearch("");
      } else {
        navigate(PUBLIC_ROUTES.verifier);
      }
      return;
    }
    if (isVerifyRoute && routeVerifyCode === normalized) {
      void handleCodeSearch(normalized);
      return;
    }
    navigate(verifyCodeRoute(normalized));
  }

  function selectCredentialForVerify(credential: Credential) {
    navigateToVerifyCode(credential.code);
  }

  async function handleDownloadPackage(credential: Credential): Promise<void> {
    try {
      const pkg = await getCredentialPackage(credential.id);
      downloadCredentialPackageJson(credential.code, pkg);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Không thể tải gói chứng chỉ từ Backend.";
      showNotice("danger", message);
    }
  }

  async function handleDownloadPdf(credential: Credential): Promise<void> {
    try {
      const { blob, fileName } = await downloadCredentialPdf(credential.id);
      downloadBlobFile(fileName, blob);
      showNotice("success", `Đã tải bản chứng chỉ PDF: ${fileName}`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Không thể tải bản chứng chỉ PDF từ Backend.";
      showNotice("danger", message);
    }
  }

  async function handleCopyVerifyLink(code: string): Promise<void> {
    const url = buildVerifyUrl(code);
    const copied = await copyTextToClipboard(url);
    if (copied) {
      showNotice("success", `Đã sao chép link xác thực: ${url}`);
    } else {
      showNotice("warning", `Không thể truy cập clipboard. Link xác thực: ${url}`);
    }
  }

  function handleHeaderQuickSubmit(event: FormEvent) {
    event.preventDefault();
    if (!headerQuickCode.trim()) return;
    navigateToVerifyCode(headerQuickCode);
    setHeaderQuickCode("");
  }

  function handleInspectorTextChange(text: string) {
    const seq = ++verifySeqRef.current;
    setInspectorJsonText(text);
    setVerificationReport(null);
    setVerificationError(null);
    setIsVerifying(false);
    if (inspectorTimerRef.current !== null) {
      window.clearTimeout(inspectorTimerRef.current);
      inspectorTimerRef.current = null;
    }
    if (!text.trim()) {
      setJsonParseError(null);
      setInspectorDirty(false);
      setActivePackage(null);
      return;
    }
    setInspectorDirty(true);
    try {
      const parsed: unknown = JSON.parse(text);
      const validated = validateCredentialPackage(parsed);
      if (!validated.ok) {
        setJsonParseError(validated.error);
        setActivePackage(null);
        return;
      }
      setJsonParseError(null);
      setActivePackage(validated.value);
      inspectorTimerRef.current = window.setTimeout(() => {
        void verifyPackageNow(validated.value, seq, uploadedFileHash);
      }, 600);
    } catch {
      setJsonParseError("Cú pháp JSON không hợp lệ.");
      setActivePackage(null);
    }
  }

  async function handleJsonFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const seq = ++verifySeqRef.current;
    const content = await file.text();
    setInspectorJsonText(content);
    setVerifierMode("inspector");
    setVerificationReport(null);
    setVerificationError(null);
    setInspectorDirty(true);
    try {
      const parsed: unknown = JSON.parse(content);
      const validated = validateCredentialPackage(parsed);
      if (!validated.ok) {
        setJsonParseError(validated.error);
        setActivePackage(null);
        return;
      }
      setJsonParseError(null);
      setActivePackage(validated.value);
      setLookupCode(validated.value.payload.credentialId);
      await verifyPackageNow(validated.value, seq, uploadedFileHash);
      if (seq === verifySeqRef.current) {
        showNotice("success", `Đã nạp và đối chiếu gói chứng chỉ từ file "${file.name}".`);
      }
    } catch {
      setJsonParseError("Không thể phân tích cú pháp JSON từ file đã chọn.");
      setActivePackage(null);
    }
  }

  async function handleAttachmentFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const digest = await computeFileSha256Hex(file);
      setUploadedFileName(file.name);
      setUploadedFileHash(digest);
      if (activePackage) {
        const seq = ++verifySeqRef.current;
        await verifyPackageNow(activePackage, seq, digest);
      }
      showNotice(
        "success",
        `Đã tính và đối chiếu SHA-256 cho file "${file.name}": ${shortHash(digest, 14, 10)}`,
      );
    } catch (err) {
      showNotice(
        "danger",
        err instanceof Error ? err.message : "Không thể tính SHA-256 cho tệp tin đã chọn.",
      );
    }
  }

  function clearAttachment() {
    setUploadedFileName(null);
    setUploadedFileHash(undefined);
    if (activePackage) {
      const seq = ++verifySeqRef.current;
      void verifyPackageNow(activePackage, seq, undefined);
    }
  }

  return {
    headerQuickCode,
    setHeaderQuickCode,
    verifierMode,
    setVerifierMode,
    lookupCode,
    setLookupCode,
    activePackage,
    inspectorJsonText,
    jsonParseError,
    inspectorDirty,
    isVerifying,
    verificationError,
    uploadedFileName,
    uploadedFileHash,
    verificationReport,
    handleCodeSearch,
    navigateToVerifyCode,
    selectCredentialForVerify,
    handleDownloadPdf,
    handleDownloadPackage,
    handleCopyVerifyLink,
    handleHeaderQuickSubmit,
    handleInspectorTextChange,
    handleJsonFileUpload,
    handleAttachmentFileUpload,
    clearAttachment,
  };
}
