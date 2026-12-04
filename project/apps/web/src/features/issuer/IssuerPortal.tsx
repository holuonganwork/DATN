import type {
  AppState,
  BatchEntry,
  BatchSummary,
  BlockchainTransaction,
  Credential,
  IssuerSubTab,
  IssuerWallet,
  NoticeBanner,
  RunAction,
  UserRole,
  WalletConnectionState,
} from "../../domain";
import { IssuerBatchesTab } from "./IssuerBatchesTab";
import { IssuerCatalogTab } from "./IssuerCatalogTab";
import { IssuerCredentialsTab } from "./IssuerCredentialsTab";

interface IssuerPortalProps {
  state: AppState;
  role: UserRole;
  wallet: WalletConnectionState;
  subTab: IssuerSubTab;
  onSubTabChange: (tab: IssuerSubTab) => void;
  selectedOrg: AppState["organizations"][number];
  authorizedWallet: IssuerWallet | null;
  orgCourses: AppState["courses"];
  orgLearners: AppState["learners"];
  orgBatches: AppState["batches"];
  selectedBatch: BatchSummary | undefined;
  selectedBatchEntries: BatchEntry[];
  isLoadingBatchEntries: boolean;
  orgCredentials: AppState["credentials"];
  learnerSearch: string;
  credStatusFilter: string;
  publishTxState: BlockchainTransaction | null;
  publishTxError: string | null;
  isPublishingOnChain: boolean;
  onLearnerSearchChange: (search: string) => void;
  onLearnersPageChange: (page: number) => void;
  onBatchesPageChange: (page: number) => void;
  onCredStatusFilterChange: (status: string) => void;
  onCredentialsPageChange: (page: number) => void;
  onReloadWorkspace: () => Promise<void>;
  onReloadBatchAndWorkspace: (batchId: string) => Promise<void>;
  onPublishBatchOnChain: (batch: BatchSummary) => Promise<void>;
  onSelectBatch: (batchId: string) => void;
  runAction: RunAction;
  onNotify: (tone: NoticeBanner["tone"], message: string) => void;
  onSelectCredentialForVerify: (credential: Credential) => void;
  onOpenCredentialDetail: (credentialId: string) => void;
  onOpenRevokeModal: (credential: Credential) => void;
  onOpenReissueModal: (credential: Credential) => void;
  onDownloadPackage: (credential: Credential) => void;
}

export function IssuerPortal({
  state,
  role,
  wallet,
  subTab,
  onSubTabChange,
  selectedOrg,
  authorizedWallet,
  orgCourses,
  orgLearners,
  orgBatches,
  selectedBatch,
  selectedBatchEntries,
  isLoadingBatchEntries,
  orgCredentials,
  learnerSearch,
  credStatusFilter,
  publishTxState,
  publishTxError,
  isPublishingOnChain,
  onLearnerSearchChange,
  onLearnersPageChange,
  onBatchesPageChange,
  onCredStatusFilterChange,
  onCredentialsPageChange,
  onReloadWorkspace,
  onReloadBatchAndWorkspace,
  onPublishBatchOnChain,
  onSelectBatch,
  runAction,
  onNotify,
  onSelectCredentialForVerify,
  onOpenCredentialDetail,
  onOpenRevokeModal,
  onOpenReissueModal,
  onDownloadPackage,
}: IssuerPortalProps) {
  return (
    <div className="page-stack">
      <div className="page-title-bar">
        <div>
          <span className="eyebrow">KHÔNG GIAN VẬN HÀNH ĐƠN VỊ ĐÀO TẠO (UC-02 → UC-09)</span>
          <h1>
            {subTab === "batches"
              ? "Đường ống Phát hành Lô Chứng chỉ (Batches)"
              : subTab === "credentials"
                ? "Sổ đăng ký Chứng chỉ của Đơn vị"
                : "Quản lý Danh mục Khóa học & Học viên"}
          </h1>
        </div>

        <div className="segmented-tabs">
          <button
            type="button"
            className={subTab === "batches" ? "seg-btn active" : "seg-btn"}
            onClick={() => onSubTabChange("batches")}
          >
            Lô phát hành ({state.pagination.batches.total})
          </button>
          <button
            type="button"
            className={subTab === "credentials" ? "seg-btn active" : "seg-btn"}
            onClick={() => onSubTabChange("credentials")}
          >
            Sổ Chứng chỉ ({state.pagination.credentials.total})
          </button>
          <button
            type="button"
            className={subTab === "catalog" ? "seg-btn active" : "seg-btn"}
            onClick={() => onSubTabChange("catalog")}
          >
            Khóa học &amp; Học viên ({state.pagination.courses.total + state.pagination.learners.total})
          </button>
        </div>
      </div>

      {subTab === "batches" && (
        <IssuerBatchesTab
          state={state}
          role={role}
          wallet={wallet}
          selectedOrg={selectedOrg}
          authorizedWallet={authorizedWallet}
          orgCourses={orgCourses}
          orgLearners={orgLearners}
          orgBatches={orgBatches}
          batchesPagination={state.pagination.batches}
          selectedBatch={selectedBatch}
          selectedBatchEntries={selectedBatchEntries}
          isLoadingBatchEntries={isLoadingBatchEntries}
          publishTxState={publishTxState}
          publishTxError={publishTxError}
          isPublishingOnChain={isPublishingOnChain}
          onBatchesPageChange={onBatchesPageChange}
          onSelectBatch={onSelectBatch}
          onSubTabChange={onSubTabChange}
          onReloadBatchAndWorkspace={onReloadBatchAndWorkspace}
          onPublishBatchOnChain={onPublishBatchOnChain}
          runAction={runAction}
          onNotify={onNotify}
          onSelectCredentialForVerify={onSelectCredentialForVerify}
          onOpenCredentialDetail={onOpenCredentialDetail}
        />
      )}

      {subTab === "credentials" && (
        <IssuerCredentialsTab
          selectedOrg={selectedOrg}
          orgCredentials={orgCredentials}
          credentialsPagination={state.pagination.credentials}
          statusFilter={credStatusFilter}
          onStatusFilterChange={onCredStatusFilterChange}
          onCredentialsPageChange={onCredentialsPageChange}
          onSelectCredentialForVerify={onSelectCredentialForVerify}
          onOpenCredentialDetail={onOpenCredentialDetail}
          onOpenRevokeModal={onOpenRevokeModal}
          onOpenReissueModal={onOpenReissueModal}
          onDownloadPackage={onDownloadPackage}
        />
      )}

      {subTab === "catalog" && (
        <IssuerCatalogTab
          selectedOrg={selectedOrg}
          orgCourses={orgCourses}
          orgLearners={orgLearners}
          learnersPagination={state.pagination.learners}
          learnerSearch={learnerSearch}
          onLearnerSearchChange={onLearnerSearchChange}
          onLearnersPageChange={onLearnersPageChange}
          onReloadWorkspace={onReloadWorkspace}
          runAction={runAction}
        />
      )}
    </div>
  );
}
