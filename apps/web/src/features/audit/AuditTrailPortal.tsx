import { roleLabels, type AppState } from "../../domain";
import { PaginationBar } from "../../components/ui/PaginationBar";

interface AuditTrailPortalProps {
  state: AppState;
  categoryFilter: string;
  onCategoryFilterChange: (category: string) => void;
  onPageChange: (page: number) => void;
}

export function AuditTrailPortal({
  state,
  categoryFilter,
  onCategoryFilterChange,
  onPageChange,
}: AuditTrailPortalProps) {
  return (
    <div className="page-stack">
      <div className="page-title-bar">
        <div>
          <span className="eyebrow">NHẬT KÝ SỰ KIỆN & ĐỐI SOÁT NGHIỆP VỤ</span>
          <h1>Nhật ký Kiểm toán Hệ thống (Audit Trail)</h1>
        </div>

        <div className="filter-bar">
          <select
            value={categoryFilter}
            onChange={(event) => onCategoryFilterChange(event.target.value)}
            aria-label="Lọc phân mục kiểm toán"
          >
            <option value="ALL">Tất cả phân mục ({state.pagination.events.total})</option>
            <option value="BATCH">Lô phát hành (BATCH)</option>
            <option value="CREDENTIAL">Chứng chỉ (CREDENTIAL)</option>
            <option value="ORGANIZATION">Tổ chức đào tạo (ORGANIZATION)</option>
            <option value="COURSE">Khóa đào tạo (COURSE)</option>
            <option value="LEARNER">Học viên (LEARNER)</option>
            <option value="USER">Tài khoản (USER)</option>
          </select>
        </div>
      </div>

      <div className="panel-card">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Thời gian</th>
                <th>Phân mục</th>
                <th>Hành động</th>
                <th>Tác nhân thực hiện</th>
                <th>Chi tiết kỹ thuật & Mã tương quan</th>
              </tr>
            </thead>
            <tbody>
              {state.events.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="empty-state-cell">
                      <strong>
                        Chưa có sự kiện kiểm toán nào được ghi nhận hoặc vai trò hiện tại không có
                        quyền xem.
                      </strong>
                    </div>
                  </td>
                </tr>
              ) : (
                state.events.map((ev) => (
                  <tr key={ev.id}>
                    <td>
                      <code>{ev.time}</code>
                    </td>
                    <td>
                      <span className="status-pill tone-info">{ev.aggregateType}</span>
                    </td>
                    <td>
                      <strong>{ev.action}</strong>
                    </td>
                    <td>
                      <span>{ev.actorName ?? "Hệ thống"}</span>
                      <div className="cell-sub">
                        {ev.actorRole ? roleLabels[ev.actorRole] : "Hệ thống"}
                      </div>
                    </td>
                    <td>
                      <span>{ev.detail}</span>
                      <div className="cell-sub">
                        Correlation ID: <code>{ev.correlationId}</code>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <PaginationBar
          pagination={state.pagination.events}
          itemLabel="sự kiện"
          onPageChange={onPageChange}
        />
      </div>
    </div>
  );
}
