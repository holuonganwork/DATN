import type {
  BatchStatus,
  BlockchainTxStatus,
  ConsolePage,
  CredentialStatus,
  IssuanceMode,
  OrganizationStatus,
  PublicPage,
  TrustedChain,
  UserRole,
  VerificationReport,
  VerifyResult,
} from "./types";

export const TRUSTED_CHAINS: TrustedChain[] = [
  {
    chainId: 31337,
    name: "Anvil Local EVM (31337)",
    registryAddress: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
    rpcUrl: "http://127.0.0.1:8545",
    explorerLabel: "Anvil Local Block Explorer",
  },
  {
    chainId: 84532,
    name: "Base Sepolia Testnet (84532)",
    registryAddress: "0x8a91c09b57b16a2a04f4d3f91b74b07e849013d2",
    rpcUrl: "https://sepolia.base.org",
    explorerLabel: "BaseScan Sepolia",
  },
];

export const BATCH_PIPELINE_STEPS: BatchStatus[] = [
  "DRAFT",
  "VALIDATED",
  "APPROVED",
  "FROZEN",
  "PENDING_CHAIN",
  "CONFIRMED",
];

export const publicPageLabels: Record<PublicPage, string> = {
  home: "Trang chủ",
  verifier: "Xác thực Chứng chỉ",
  directory: "Danh bạ Đơn vị Đào tạo",
  standards: "Chuẩn Kỹ thuật & Mật mã",
};

export const consolePageLabels: Record<ConsolePage, string> = {
  overview: "Tổng quan Đơn vị",
  batches: "Lô phát hành (Batches)",
  credentials: "Sổ Chứng chỉ (Credentials)",
  catalog: "Khóa học & Học viên",
  admin: "Quản trị Tổ chức (Admin)",
  events: "Nhật ký Kiểm toán (Audit Trail)",
  holder: "Chứng chỉ của tôi (Holder)",
};

export const batchStatusLabels: Record<BatchStatus, string> = {
  DRAFT: "Bản nháp",
  VALIDATED: "Đã kiểm tra",
  APPROVED: "Đã duyệt",
  FROZEN: "Đã đóng băng",
  PENDING_CHAIN: "Chờ xác nhận chuỗi",
  CONFIRMED: "Đã xác nhận phát hành",
  FAILED: "Lỗi giao dịch",
};

export const credentialStatusLabels: Record<CredentialStatus, string> = {
  PREPARED: "Đã đóng băng chờ ký",
  ISSUED: "Đang hiệu lực",
  REVOKED: "Đã thu hồi",
  SUPERSEDED: "Đã thay thế (Cấp lại)",
};

export const organizationStatusLabels: Record<OrganizationStatus, string> = {
  PENDING: "Chờ thẩm định",
  ACTIVE: "Đang hoạt động",
  SUSPENDED: "Tạm ngưng",
  REVOKED: "Thu hồi quyền",
};

export const roleLabels: Record<UserRole, string> = {
  SYSTEM_ADMIN: "Quản trị Hệ thống",
  ISSUER_OPERATOR: "Chuyên viên Phát hành",
  ISSUER_APPROVER: "Người Duyệt & Ký số",
  AUDITOR: "Kiểm toán viên",
  HOLDER: "Học viên (Holder)",
};

export const roleDescriptions: Record<UserRole, string> = {
  ISSUER_OPERATOR:
    "Quản lý danh mục khóa học, hồ sơ học viên, khởi tạo lô chứng chỉ và chạy kiểm tra tính hợp lệ dữ liệu (UC-02, UC-03).",
  ISSUER_APPROVER:
    "Phê duyệt lô phát hành, đóng băng cây Merkle, ký số bằng ví EVM của đơn vị, thu hồi và cấp lại chứng chỉ (UC-04 → UC-09).",
  SYSTEM_ADMIN:
    "Đăng ký tổ chức đào tạo mới, phê duyệt trạng thái hoạt động và cấp phép địa chỉ ví EVM phát hành trên hợp đồng thông minh (UC-01).",
  AUDITOR:
    "Giám sát độc lập toàn bộ lịch sử sự kiện, đối chiếu giao dịch neo lô và trạng thái thu hồi trên chuỗi.",
  HOLDER:
    "Xem danh sách chứng chỉ đã phát hành của cá nhân, tải bản PDF chính thức kèm mã QR và gói JSON chứng minh.",
};

export const issuanceModeLabels: Record<IssuanceMode, string> = {
  OFF_CHAIN: "Off-chain Registry",
  MOCK: "Mock EVM Gateway",
  EVM: "On-chain EVM",
};

export const blockchainTxStatusLabels: Record<BlockchainTxStatus, string> = {
  AWAITING_SIGNATURE: "Chờ ký ví EVM",
  SUBMITTED: "Đã gửi lên mạng, chờ block",
  CONFIRMED: "Đã xác nhận trên chuỗi",
  FAILED: "Giao dịch thất bại",
  UNKNOWN: "Chưa xác định (RPC tạm gián đoạn)",
};

export interface VerdictDisplayMeta {
  badge: string;
  title: string;
  summary: string;
  tone: "valid" | "danger" | "warn";
}

export const verifyMeta: Record<VerifyResult, VerdictDisplayMeta> = {
  VALID: {
    badge: "HỢP LỆ (VALID)",
    title: "Chứng chỉ toàn vẹn, hợp lệ và đang có hiệu lực",
    summary:
      "Dữ liệu chuẩn hóa JCS, bằng chứng nhánh Merkle và bản ghi sổ đăng ký trùng khớp, chưa ghi nhận thu hồi hoặc hết hạn.",
    tone: "valid",
  },
  INVALID: {
    badge: "SAI BẰNG CHỨNG (INVALID)",
    title: "Dữ liệu chứng chỉ, nhánh Merkle hoặc nguồn phát hành không hợp lệ",
    summary:
      "Nội dung trong gói chứng chỉ hoặc bằng chứng Merkle không khớp với bản ghi đã phát hành.",
    tone: "danger",
  },
  REVOKED: {
    badge: "ĐÃ THU HỒI (REVOKED)",
    title: "Chứng chỉ đã bị đơn vị đào tạo thu hồi",
    summary:
      "Bằng chứng phát hành gốc tồn tại nhưng chứng chỉ này đã bị thu hồi chính thức và không còn giá trị sử dụng.",
    tone: "danger",
  },
  SUPERSEDED: {
    badge: "ĐÃ THAY THẾ (SUPERSEDED)",
    title: "Chứng chỉ đã được thay thế bởi bản cấp lại mới hơn",
    summary:
      "Chứng chỉ gốc này đã được đơn vị đào tạo cấp lại bằng một mã chứng chỉ mới hơn trên sổ đăng ký.",
    tone: "warn",
  },
  EXPIRED: {
    badge: "ĐÃ HẾT HẠN (EXPIRED)",
    title: "Chứng chỉ đã quá thời hạn hiệu lực ghi nhận",
    summary:
      "Bằng chứng mật mã hợp lệ nhưng chứng chỉ đã vượt quá ngày hết hạn (expiresAt) do đơn vị đào tạo quy định.",
    tone: "warn",
  },
  INDETERMINATE: {
    badge: "CHƯA XÁC ĐỊNH (INDETERMINATE)",
    title: "Không thể xác nhận trạng thái On-chain",
    summary:
      "Lô chứng chỉ đang chờ xác nhận khối hoặc kết nối EVM RPC hiện không khả dụng nên chưa thể kết luận hiệu lực.",
    tone: "warn",
  },
  NOT_FOUND: {
    badge: "KHÔNG TÌM THẤY (NOT FOUND)",
    title: "Không tìm thấy chứng chỉ hoặc lô phát hành trên sổ đăng ký",
    summary:
      "Mã chứng chỉ hoặc mã lô phát hành không tồn tại hoặc chưa được phát hành trong hệ thống.",
    tone: "danger",
  },
};

export function resolveVerificationVerdictMeta(report: VerificationReport): VerdictDisplayMeta {
  const base = verifyMeta[report.result];
  const anchorCheck = report.checks.find(
    (c) => c.key === "on_chain_anchor" || c.name === "on_chain_anchor",
  );
  const revocationCheck = report.checks.find(
    (c) => c.key === "revocation" || c.name === "revocation",
  );

  if (report.result === "VALID") {
    if (anchorCheck?.status === "PASS") {
      return {
        ...base,
        title: "Chứng chỉ toàn vẹn, hợp lệ và đã đối chiếu On-chain",
        summary:
          "Dữ liệu chuẩn hóa JCS, nhánh Merkle và gốc neo trên hợp đồng thông minh (on-chain) đều trùng khớp, chứng chỉ chưa bị thu hồi.",
      };
    }
    return {
      ...base,
      title: "Chứng chỉ hợp lệ (Xác thực Off-chain)",
      summary:
        "Dữ liệu JCS, nhánh Merkle và sổ đăng ký cơ sở dữ liệu trùng khớp. Kiểm tra hợp đồng thông minh on-chain đang ở trạng thái bỏ qua (SKIPPED).",
    };
  }

  if (report.result === "REVOKED") {
    const onChainRevoked =
      anchorCheck?.status === "PASS" ||
      (revocationCheck?.detail?.toLowerCase().includes("on-chain") ?? false);
    if (onChainRevoked) {
      return {
        ...base,
        title: "Chứng chỉ đã bị thu hồi (Xác nhận trên Blockchain)",
        summary:
          "Bằng chứng phát hành gốc tồn tại nhưng chứng chỉ đã bị đơn vị đào tạo thu hồi chính thức trên hợp đồng thông minh.",
      };
    }
    return {
      ...base,
      title: "Chứng chỉ đã bị thu hồi trên sổ đăng ký",
      summary:
        "Đơn vị đào tạo đã ghi nhận lệnh thu hồi chứng chỉ trên hệ thống; chứng chỉ này không còn giá trị pháp lý.",
    };
  }

  return base;
}
