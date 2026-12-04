import { useState, type FormEvent } from "react";
import { CsvImportBox } from "../../components/ui/CsvImportBox";
import { PaginationBar } from "../../components/ui/PaginationBar";
import type { AppState, PaginationMeta, RunAction } from "../../domain";
import { createCourse, createLearner, importLearners } from "../../services";

interface IssuerCatalogTabProps {
  selectedOrg: AppState["organizations"][number];
  orgCourses: AppState["courses"];
  orgLearners: AppState["learners"];
  learnersPagination: PaginationMeta;
  learnerSearch: string;
  onLearnerSearchChange: (search: string) => void;
  onLearnersPageChange: (page: number) => void;
  onReloadWorkspace: () => Promise<void>;
  runAction: RunAction;
}

export function IssuerCatalogTab({
  selectedOrg,
  orgCourses,
  orgLearners,
  learnersPagination,
  learnerSearch,
  onLearnerSearchChange,
  onLearnersPageChange,
  onReloadWorkspace,
  runAction,
}: IssuerCatalogTabProps) {
  const [courseCode, setCourseCode] = useState<string>("");
  const [courseTitle, setCourseTitle] = useState<string>("");
  const [courseVersion, setCourseVersion] = useState<string>("");
  const [courseHours, setCourseHours] = useState<string>("");
  const [courseGradingRule, setCourseGradingRule] = useState<string>("");

  const [learnerCode, setLearnerCode] = useState<string>("");
  const [learnerName, setLearnerName] = useState<string>("");
  const [learnerCohort, setLearnerCohort] = useState<string>("");

  async function handleCreateCourse(event: FormEvent) {
    event.preventDefault();
    const created = await runAction(
      () =>
        createCourse({
          organizationId: selectedOrg.id,
          code: courseCode,
          name: courseTitle,
          version: courseVersion,
          durationHours: Number(courseHours),
          gradingRule: courseGradingRule,
        }),
      "Đã thêm chương trình đào tạo mới.",
    );
    if (!created) return;
    setCourseCode("");
    setCourseTitle("");
    setCourseVersion("");
    setCourseHours("");
    setCourseGradingRule("");
  }

  async function handleCreateLearner(event: FormEvent) {
    event.preventDefault();
    const created = await runAction(
      () =>
        createLearner({
          organizationId: selectedOrg.id,
          subjectRef: learnerCode,
          displayName: learnerName,
          cohort: learnerCohort,
        }),
      (learner) => `Đã thêm học viên ${learner.displayName}.`,
    );
    if (!created) return;
    setLearnerCode("");
    setLearnerName("");
    setLearnerCohort("");
  }

  async function handleImportLearnersCsv(csvText: string): Promise<string> {
    const res = await importLearners({ csv: csvText });
    await onReloadWorkspace();
    return `Đã nhập ${res.importedCount} hồ sơ học viên từ CSV thành công.`;
  }

  return (
    <div className="catalog-grid-2">
      <div className="panel-card">
        <div className="panel-head">
          <div>
            <span className="eyebrow">CHƯƠNG TRÌNH ĐÀO TẠO (UC-02)</span>
            <h2>Danh mục Khóa học ({orgCourses.length})</h2>
          </div>
        </div>

        <form className="compact-form" onSubmit={(event) => void handleCreateCourse(event)}>
          <div className="form-grid-2">
            <label className="form-field">
              <span>Mã khóa học</span>
              <input
                value={courseCode}
                onChange={(event) => setCourseCode(event.target.value)}
                placeholder="Nhập mã khóa học..."
                required
              />
            </label>
            <label className="form-field">
              <span>Phiên bản chương trình</span>
              <input
                value={courseVersion}
                onChange={(event) => setCourseVersion(event.target.value)}
                placeholder="Nhập phiên bản (VD: 2026.1)..."
                required
              />
            </label>
          </div>
          <label className="form-field">
            <span>Tên chương trình đào tạo</span>
            <input
              value={courseTitle}
              onChange={(event) => setCourseTitle(event.target.value)}
              placeholder="Nhập tên chương trình đào tạo..."
              required
            />
          </label>
          <div className="form-grid-2">
            <label className="form-field">
              <span>Thời lượng (giờ)</span>
              <input
                type="number"
                min={1}
                max={2000}
                value={courseHours}
                onChange={(event) => setCourseHours(event.target.value)}
                placeholder="Nhập số giờ đào tạo..."
                required
              />
            </label>
            <label className="form-field">
              <span>Quy tắc xét hoàn thành</span>
              <input
                value={courseGradingRule}
                onChange={(event) => setCourseGradingRule(event.target.value)}
                placeholder="Nhập điều kiện xét đạt..."
                required
              />
            </label>
          </div>
          <button type="submit" className="btn-primary">
            + Thêm Khóa học
          </button>
        </form>

        <table className="data-table">
          <thead>
            <tr>
              <th>Mã khóa</th>
              <th>Tên chương trình đào tạo</th>
              <th>Thời lượng</th>
            </tr>
          </thead>
          <tbody>
            {orgCourses.length === 0 ? (
              <tr>
                <td colSpan={3}>
                  <div className="empty-state-cell">
                    <strong>Chưa có khóa học nào.</strong>
                  </div>
                </td>
              </tr>
            ) : (
              orgCourses.map((course) => (
                <tr key={course.id}>
                  <td>
                    <code>{course.code}</code>
                    <div className="cell-sub">{course.version}</div>
                  </td>
                  <td>
                    <strong>{course.name}</strong>
                    <div className="cell-sub">{course.gradingRule}</div>
                  </td>
                  <td>{course.durationHours} giờ</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="panel-card">
        <div className="panel-head">
          <div>
            <span className="eyebrow">HỒ SƠ NGƯỜI HỌC (UC-02)</span>
            <h2>Danh sách Học viên ({learnersPagination.total})</h2>
          </div>

          <div className="filter-bar">
            <input
              value={learnerSearch}
              onChange={(event) => onLearnerSearchChange(event.target.value)}
              placeholder="Tìm mã hoặc tên học viên..."
              aria-label="Tìm học viên"
            />
          </div>
        </div>

        <form className="compact-form" onSubmit={(event) => void handleCreateLearner(event)}>
          <div className="form-grid-2">
            <label className="form-field">
              <span>Mã định danh học viên</span>
              <input
                value={learnerCode}
                onChange={(event) => setLearnerCode(event.target.value)}
                placeholder="Nhập mã học viên..."
                required
              />
            </label>
            <label className="form-field">
              <span>Khóa / Lớp</span>
              <input
                value={learnerCohort}
                onChange={(event) => setLearnerCohort(event.target.value)}
                placeholder="Nhập khóa/lớp (tùy chọn)..."
              />
            </label>
          </div>
          <label className="form-field">
            <span>Họ và tên học viên</span>
            <input
              value={learnerName}
              onChange={(event) => setLearnerName(event.target.value)}
              placeholder="Nhập họ và tên học viên..."
              required
            />
          </label>
          <button type="submit" className="btn-primary">
            + Thêm Học viên
          </button>
        </form>

        <CsvImportBox
          eyebrow="NHẬP HÀNG LOẠT HỌC VIÊN (CSV)"
          title="Import danh sách Học viên từ CSV"
          hint="Cột chuẩn: subjectRef,displayName,cohort,contactRef (tối đa 2.000 dòng / 5 MB)."
          placeholder={"subjectRef,displayName,cohort\nHV-2026-001,Tran Van B,K67-CNTT"}
          submitLabel="Nhập danh sách Học viên CSV"
          onImportCsv={handleImportLearnersCsv}
        />

        <table className="data-table">
          <thead>
            <tr>
              <th>Mã học viên</th>
              <th>Họ và tên</th>
              <th>Khóa / Lớp</th>
            </tr>
          </thead>
          <tbody>
            {orgLearners.length === 0 ? (
              <tr>
                <td colSpan={3}>
                  <div className="empty-state-cell">
                    <strong>Chưa có hồ sơ học viên nào.</strong>
                  </div>
                </td>
              </tr>
            ) : (
              orgLearners.map((learner) => (
                <tr key={learner.id}>
                  <td>
                    <code>{learner.subjectRef}</code>
                  </td>
                  <td>
                    <strong>{learner.displayName}</strong>
                  </td>
                  <td>{learner.cohort ?? "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <PaginationBar
          pagination={learnersPagination}
          itemLabel="học viên"
          onPageChange={onLearnersPageChange}
        />
      </div>
    </div>
  );
}
