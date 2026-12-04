import type { PaginationMeta } from "../../domain";

interface PaginationBarProps {
  pagination: PaginationMeta;
  itemLabel: string;
  onPageChange: (page: number) => void;
}

export function PaginationBar({ pagination, itemLabel, onPageChange }: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(pagination.total / Math.max(1, pagination.pageSize)));
  const currentPage = Math.min(Math.max(1, pagination.page), totalPages);

  return (
    <div className="pagination-bar" role="navigation" aria-label={`Phân trang ${itemLabel}`}>
      <span className="pagination-summary">
        Trang <strong>{currentPage}</strong> / {totalPages} · Tổng{" "}
        <strong>{pagination.total}</strong> {itemLabel}
      </span>
      <div className="pagination-actions">
        <button
          type="button"
          className="btn-secondary btn-xs"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(currentPage - 1)}
        >
          ← Trước
        </button>
        <button
          type="button"
          className="btn-secondary btn-xs"
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(currentPage + 1)}
        >
          Sau →
        </button>
      </div>
    </div>
  );
}
