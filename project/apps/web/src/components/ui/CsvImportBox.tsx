import { useState, type ChangeEvent } from "react";
import type { ImportRowError } from "../../domain";
import { ApiError } from "../../services";

interface CsvImportBoxProps {
  eyebrow: string;
  title: string;
  hint: string;
  placeholder: string;
  submitLabel: string;
  disabled?: boolean;
  onImportCsv: (csvText: string) => Promise<string>;
}

function extractRowErrors(error: unknown): ImportRowError[] {
  if (!(error instanceof ApiError) || !error.details) {
    return [];
  }
  const raw = error.details.rowErrors;
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter(
    (item): item is ImportRowError =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as ImportRowError).row === "number" &&
      Array.isArray((item as ImportRowError).errors),
  );
}

export function CsvImportBox({
  eyebrow,
  title,
  hint,
  placeholder,
  submitLabel,
  disabled = false,
  onImportCsv,
}: CsvImportBoxProps) {
  const [csvText, setCsvText] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<ImportRowError[]>([]);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    setErrorMessage(null);
    setRowErrors([]);
    setSuccessMessage(null);
    event.target.value = "";
  }

  async function handleSubmit() {
    if (!csvText.trim() || disabled || isSubmitting) return;
    setIsSubmitting(true);
    setErrorMessage(null);
    setRowErrors([]);
    setSuccessMessage(null);
    try {
      const msg = await onImportCsv(csvText);
      setSuccessMessage(msg);
      setCsvText("");
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Nhập dữ liệu CSV thất bại.";
      setErrorMessage(msg);
      setRowErrors(extractRowErrors(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="csv-import-box">
      <div className="csv-import-head">
        <div>
          <span className="eyebrow">{eyebrow}</span>
          <h3>{title}</h3>
          <p className="panel-desc">{hint}</p>
        </div>
        <label className="file-upload-btn btn-xs-label">
          <input
            type="file"
            accept=".csv,text/csv"
            disabled={disabled || isSubmitting}
            onChange={(event) => void handleFileSelect(event)}
          />
          <span>Chọn file .csv</span>
        </label>
      </div>

      <textarea
        className="csv-textarea"
        rows={4}
        value={csvText}
        onChange={(event) => {
          setCsvText(event.target.value);
          setErrorMessage(null);
          setSuccessMessage(null);
        }}
        placeholder={placeholder}
        disabled={disabled || isSubmitting}
        spellCheck={false}
      />

      <div className="csv-import-actions">
        <button
          type="button"
          className="btn-secondary btn-sm"
          disabled={disabled || isSubmitting || !csvText.trim()}
          onClick={() => void handleSubmit()}
        >
          {isSubmitting ? "Đang nhập dữ liệu..." : submitLabel}
        </button>
      </div>

      {successMessage && <div className="inline-success">{successMessage}</div>}
      {errorMessage && <div className="inline-error">{errorMessage}</div>}

      {rowErrors.length > 0 && (
        <div className="table-wrap csv-errors-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Dòng</th>
                <th>Mã học viên</th>
                <th>Chi tiết lỗi</th>
              </tr>
            </thead>
            <tbody>
              {rowErrors.map((err, index) => (
                <tr key={`${err.row}-${index}`}>
                  <td>
                    <code>#{err.row}</code>
                  </td>
                  <td>
                    <code>{err.subjectRef ?? "—"}</code>
                  </td>
                  <td>{err.errors.join("; ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
