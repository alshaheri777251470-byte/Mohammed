import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { useSecurity } from '../context/SecurityContext';
import { CustomFieldDef, MortakizState } from '../types/mortakiz';
import { normalizeArabicSearch } from '../utils/dateAndId';
import { parseCoordinates } from '../utils/exporters';
import { ExportShareMenu } from './ExportShareMenu';

export const SectionCard: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, subtitle, actions, children, className = '' }) => (
  <section className={`min-w-0 max-w-full rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5 dark:border-slate-700 dark:bg-slate-900 ${className}`}>
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-bold text-[#0F2537] dark:text-white">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
    {children}
  </section>
);

export const FieldWrapper: React.FC<{
  label: string;
  required?: boolean;
  children: React.ReactNode;
}> = ({ label, required, children }) => (
  <div className="flex min-w-0 flex-col gap-1.5">
    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
      {label}
      {required && <span className="mr-1 text-red-600">*</span>}
    </label>
    {children}
  </div>
);

export const inputClass =
  'min-h-[44px] w-full max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-600 dark:bg-slate-800 dark:text-white';

export const btnPrimaryClass =
  'inline-flex min-h-[44px] max-w-full items-center justify-center gap-2 rounded-xl bg-[#0F2537] px-4 py-2 text-center text-sm font-semibold text-white transition-colors hover:bg-[#173650] disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-700 sm:whitespace-nowrap touch-manipulation';

export const btnTealClass =
  'inline-flex min-h-[44px] max-w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2 text-center text-sm font-semibold text-white transition-colors hover:bg-teal-700 disabled:opacity-50 sm:whitespace-nowrap touch-manipulation';

export const btnOutlineClass =
  'inline-flex min-h-[44px] max-w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-center text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 sm:whitespace-nowrap touch-manipulation';

export const btnDangerClass =
  'inline-flex min-h-[44px] max-w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-center text-sm font-semibold text-red-700 transition-colors hover:bg-red-100 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300 sm:whitespace-nowrap touch-manipulation';

export interface TableColumn<T> {
  key: string;
  label: string;
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
}

export interface TableExportConfig<T> {
  title: string;
  subtitle?: string;
  systemName?: string;
  headers: string[];
  mapRow: (row: T) => Array<string | number>;
  whatsappNumber?: string;
  onNotify?: (msg: string) => void;
  onLoggedExport?: (formatLabel: string) => void;
}

export function PaginatedDataTable<T extends { id: string }>({
  rows,
  columns,
  searchExtractor,
  emptyTitle = 'لا توجد سجلات مطابقة',
  emptyAction,
  pageSize = 10,
  exportConfig,
}: {
  rows: T[];
  columns: TableColumn<T>[];
  searchExtractor: (row: T) => string;
  emptyTitle?: string;
  emptyAction?: React.ReactNode;
  pageSize?: number;
  exportConfig?: TableExportConfig<T>;
}) {
  const { blockUnauthorizedCopy, isOwnerApproved } = useSecurity();
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [sortKey, setSortKey] = useState<string>('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const indexedRows = useMemo(
    () =>
      rows.map((r) => ({
        row: r,
        searchNorm: normalizeArabicSearch(searchExtractor(r)),
      })),
    [rows, searchExtractor]
  );

  const filtered = useMemo(() => {
    const q = normalizeArabicSearch(deferredQuery);
    let list = q ? indexedRows.filter((item) => item.searchNorm.includes(q)).map((i) => i.row) : rows;
    if (sortKey) {
      const col = columns.find((c) => c.key === sortKey);
      if (col && col.sortValue) {
        const getVal = col.sortValue;
        list = [...list].sort((a, b) => {
          const av = getVal(a);
          const bv = getVal(b);
          const cmp =
            typeof av === 'number' && typeof bv === 'number'
              ? av - bv
              : String(av).localeCompare(String(bv), 'ar');
          return sortDir === 'asc' ? cmp : -cmp;
        });
      }
    }
    return list;
  }, [indexedRows, rows, deferredQuery, sortKey, sortDir, columns]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  return (
    <div className="min-w-0 max-w-full space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-0 w-full flex-1 sm:w-auto sm:min-w-[220px] sm:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="تصفية سريعة في الجدول..."
            className="min-h-[44px] w-full max-w-full rounded-xl border border-slate-300 bg-white pr-9 pl-3 text-base text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-600 dark:bg-slate-800 dark:text-white"
          />
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <div className="text-xs font-medium tabular-nums text-slate-500 dark:text-slate-400">
            إجمالي المطابق: {filtered.length} سجل
          </div>
          {exportConfig && (
            <ExportShareMenu
              title={exportConfig.title}
              subtitle={exportConfig.subtitle}
              systemName={exportConfig.systemName}
              headers={exportConfig.headers}
              rows={filtered.map(exportConfig.mapRow)}
              whatsappNumber={exportConfig.whatsappNumber}
              onNotify={exportConfig.onNotify}
              onLoggedExport={exportConfig.onLoggedExport}
            />
          )}
        </div>
      </div>

      {pageRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 py-10 text-center dark:border-slate-700">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">{emptyTitle}</p>
          {emptyAction && <div className="mt-3">{emptyAction}</div>}
        </div>
      ) : (
        <div className="table-scroll-container rounded-xl border border-slate-200 dark:border-slate-700">
          <table className={`w-full border-collapse text-right text-sm ${blockUnauthorizedCopy && !isOwnerApproved ? 'protected-copy-zone' : ''}`}>
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/80">
                {columns.map((col) => (
                  <th key={col.key} className="whitespace-nowrap px-3.5 py-3 text-xs font-bold text-[#0F2537] dark:text-slate-200">
                    {col.sortValue ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className="inline-flex items-center gap-1 hover:text-teal-600 dark:hover:text-teal-400"
                      >
                        <span>{col.label}</span>
                        {sortKey === col.key &&
                          (sortDir === 'asc' ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />)}
                      </button>
                    ) : (
                      col.label
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {pageRows.map((row) => (
                <tr key={row.id} className="fast-table-row hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  {columns.map((col) => (
                    <td key={col.key} className="px-3.5 py-3 align-top text-slate-800 dark:text-slate-200">
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-1 text-xs">
          <span className="tabular-nums text-slate-500 dark:text-slate-400">
            صفحة {safePage} من {totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 font-medium text-slate-700 disabled:opacity-40 dark:border-slate-600 dark:text-slate-200"
            >
              <ChevronRight className="h-4 w-4" />
              <span>السابق</span>
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 font-medium text-slate-700 disabled:opacity-40 dark:border-slate-600 dark:text-slate-200"
            >
              <span>التالي</span>
              <ChevronLeft className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export type CustomFieldValuesMap = Record<string, string | number | boolean | string[]>;

export function parseFieldOptions(raw?: string): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[,،\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

export function getCustomFieldsForSection(
  allFields: CustomFieldDef[] | undefined,
  sectionKey: string
): CustomFieldDef[] {
  if (!Array.isArray(allFields) || !sectionKey) return [];
  const rawId = sectionKey.startsWith('cs_') ? sectionKey.slice(3) : sectionKey;
  const csKey = sectionKey.startsWith('cs_') ? sectionKey : `cs_${sectionKey}`;
  return allFields.filter(
    (cf) => cf.targetSection === sectionKey || cf.targetSection === rawId || cf.targetSection === csKey
  );
}

export function formatCustomFieldValue(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean).join('، ');
  if (typeof val === 'boolean') return val ? 'نعم' : 'لا';
  return String(val).trim();
}

export function getCustomFieldSummary(
  fields: CustomFieldDef[],
  custom?: CustomFieldValuesMap
): Array<{ id: string; label: string; value: string }> {
  if (!custom || fields.length === 0) return [];
  return fields
    .map((f) => ({ id: f.id, label: f.label, value: formatCustomFieldValue(custom[f.id]) }))
    .filter((entry) => entry.value.length > 0);
}

export function getCustomFieldsSearchText(
  fields: CustomFieldDef[],
  custom?: CustomFieldValuesMap
): string {
  return getCustomFieldSummary(fields, custom)
    .map((entry) => `${entry.label} ${entry.value}`)
    .join(' ');
}

export function getLinkedModuleOptions(state: MortakizState | undefined, linkedModule?: string): string[] {
  if (!state || !linkedModule) return [];
  const cleanNames = (arr: Array<{ archived?: boolean }>, getLabel: (x: never) => string): string[] =>
    Array.from(
      new Set(
        arr
          .filter((x) => !x.archived)
          .map((x) => (getLabel(x as never) || '').trim())
          .filter(Boolean)
      )
    );

  if (linkedModule.startsWith('cs_')) {
    const cs = state.customSections.find((s) => s.id === linkedModule.slice(3));
    return cs ? cleanNames(cs.records, (r: { title: string }) => r.title) : [];
  }

  switch (linkedModule) {
    case 'villages':
      return cleanNames(state.villages, (v: { name: string }) => v.name);
    case 'schools':
      return cleanNames(state.schools, (s: { name: string }) => s.name);
    case 'mosques':
      return cleanNames(state.mosques, (m: { name: string }) => m.name);
    case 'facilities':
      return cleanNames(state.facilities, (f: { name: string }) => f.name);
    case 'projects':
      return cleanNames(state.projects, (p: { name: string }) => p.name);
    case 'figures':
      return cleanNames(state.figures, (f: { name: string }) => f.name);
    case 'offices':
    case 'units':
      return cleanNames(state.units, (u: { name: string }) => u.name);
    case 'tasks':
      return cleanNames(state.tasks, (t: { title: string }) => t.title);
    case 'courses':
      return cleanNames(state.courses, (c: { title: string }) => c.title);
    case 'councils':
      return cleanNames(state.councils, (c: { topic: string }) => c.topic);
    case 'meetings':
      return cleanNames(state.meetings, (m: { title: string }) => m.title);
    case 'issues':
      return cleanNames(state.reportsAndIssues, (i: { subject: string }) => i.subject);
    case 'socialAffairs':
      return cleanNames(state.socialAffairs, (s: { programName: string }) => s.programName);
    case 'studies':
      return cleanNames(state.studies, (s: { title: string }) => s.title);
    case 'catalog':
      return cleanNames(state.catalogItems, (c: { title: string }) => c.title);
    default:
      return [];
  }
}

export function prepareCustomValuesForSave(
  fields: CustomFieldDef[],
  rawValues: CustomFieldValuesMap
): { ok: boolean; error?: string; values: CustomFieldValuesMap } {
  const next: CustomFieldValuesMap = { ...rawValues };
  for (const cf of fields) {
    if (!cf.visible) continue;
    let val = next[cf.id];

    if (cf.type === 'auto') {
      const existing = formatCustomFieldValue(val);
      next[cf.id] =
        existing ||
        (cf.defaultValue && cf.defaultValue.trim()) ||
        `AUTO-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      continue;
    }

    if (cf.type === 'boolean') {
      if (val === undefined || val === '') {
        const defBool = (cf.defaultValue || '').trim();
        next[cf.id] = defBool === 'نعم' || defBool.toLowerCase() === 'true' ? 'نعم' : 'لا';
      } else {
        next[cf.id] = val === true || val === 'نعم' ? 'نعم' : 'لا';
      }
      continue;
    }

    if (val === undefined || val === '') {
      if (cf.defaultValue && cf.defaultValue.trim()) {
        if (cf.type === 'multiselect') {
          next[cf.id] = parseFieldOptions(cf.defaultValue);
          val = next[cf.id];
        } else {
          next[cf.id] = cf.defaultValue.trim();
          val = next[cf.id];
        }
      }
    }

    const formatted = formatCustomFieldValue(val);
    if (cf.required && !formatted) {
      return { ok: false, error: `الحقل المخصص المطلوب "${cf.label}" لم يُعبّأ بعد.`, values: next };
    }

    if (formatted && cf.type === 'coords' && !parseCoordinates(formatted)) {
      return {
        ok: false,
        error: `قيمة الإحداثيات في "${cf.label}" غير صالحة (المتوقع مثل: 14.080, 44.475).`,
        values: next,
      };
    }

    if (formatted && cf.type === 'percent') {
      const n = Number(formatted);
      if (Number.isNaN(n) || n < 0 || n > 100) {
        return {
          ok: false,
          error: `قيمة النسبة المئوية في "${cf.label}" يجب أن تكون بين 0 و 100.`,
          values: next,
        };
      }
    }
  }
  return { ok: true, values: next };
}

export const CustomFieldsBadges: React.FC<{
  fields: CustomFieldDef[];
  custom?: CustomFieldValuesMap;
  className?: string;
}> = ({ fields, custom, className = '' }) => {
  const entries = getCustomFieldSummary(fields, custom);
  if (entries.length === 0) return null;
  return (
    <div className={`mt-1 flex flex-wrap gap-1 ${className}`}>
      {entries.map((e) => (
        <span
          key={e.id}
          className="inline-flex max-w-full items-center gap-1 rounded-md border border-teal-200 bg-teal-50/70 px-1.5 py-0.5 text-[11px] text-teal-900 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-200"
        >
          <span className="font-semibold">{e.label}:</span>
          <span className="truncate">{e.value}</span>
        </span>
      ))}
    </div>
  );
};

export const DynamicCustomFieldsInputs: React.FC<{
  fields: CustomFieldDef[];
  values: CustomFieldValuesMap;
  onChange: (fieldId: string, val: string | number | boolean | string[]) => void;
  state?: MortakizState;
}> = ({ fields, values, onChange, state }) => {
  const visible = fields.filter((f) => f.visible);
  if (visible.length === 0) return null;

  return (
    <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-800">
      {visible.map((cf) => {
        const rawCurrent = values[cf.id];
        const val = rawCurrent !== undefined ? rawCurrent : (cf.defaultValue ?? '');
        const opts = parseFieldOptions(cf.options);
        const linkedOpts = cf.linkedModule ? getLinkedModuleOptions(state, cf.linkedModule) : [];

        // If a field is linked to another module and we have options (or even when empty, give helpful note)
        if (cf.linkedModule && cf.type !== 'multiselect' && cf.type !== 'boolean' && cf.type !== 'auto' && cf.type !== 'file') {
          if (linkedOpts.length > 0) {
            const strVal = String(val);
            const hasCurrent = strVal && !linkedOpts.includes(strVal);
            return (
              <FieldWrapper key={cf.id} label={`${cf.label} (مرتبط)`} required={cf.required}>
                <select
                  required={cf.required}
                  value={strVal}
                  onChange={(e) => onChange(cf.id, e.target.value)}
                  className={inputClass}
                >
                  <option value="">اختر من السجلات المرتبطة...</option>
                  {hasCurrent && <option value={strVal}>{strVal}</option>}
                  {linkedOpts.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </FieldWrapper>
            );
          }
        }

        if (cf.type === 'textarea') {
          return (
            <FieldWrapper key={cf.id} label={cf.label} required={cf.required}>
              <textarea
                rows={2}
                required={cf.required}
                value={String(val)}
                onChange={(e) => onChange(cf.id, e.target.value)}
                className={inputClass}
              />
            </FieldWrapper>
          );
        }
        if (cf.type === 'select') {
          return (
            <FieldWrapper key={cf.id} label={cf.label} required={cf.required}>
              <select
                required={cf.required}
                value={String(val)}
                onChange={(e) => onChange(cf.id, e.target.value)}
                className={inputClass}
              >
                <option value="">اختر...</option>
                {opts.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
              {opts.length === 0 && (
                <span className="text-[11px] text-amber-600">
                  لم تُضف خيارات لهذا الحقل بعد — عدّله من منشئ الأقسام والحقول.
                </span>
              )}
            </FieldWrapper>
          );
        }
        if (cf.type === 'multiselect') {
          const effectiveOpts = linkedOpts.length > 0 ? linkedOpts : opts;
          const selectedArr = Array.isArray(rawCurrent)
            ? rawCurrent
            : typeof rawCurrent === 'string'
              ? parseFieldOptions(rawCurrent)
              : parseFieldOptions(cf.defaultValue);
          return (
            <FieldWrapper key={cf.id} label={cf.label} required={cf.required}>
              <div className="flex flex-wrap gap-2 rounded-xl border border-slate-300 p-2.5 dark:border-slate-600">
                {effectiveOpts.length === 0 ? (
                  <span className="text-[11px] text-amber-600">
                    لا توجد خيارات مضافة بعد — أضف خيارات من منشئ الأقسام والحقول.
                  </span>
                ) : (
                  effectiveOpts.map((o) => {
                    const checked = selectedArr.includes(o);
                    return (
                      <label key={o} className="inline-flex cursor-pointer items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const next = checked ? selectedArr.filter((x) => x !== o) : [...selectedArr, o];
                            onChange(cf.id, next);
                          }}
                        />
                        <span>{o}</span>
                      </label>
                    );
                  })
                )}
              </div>
            </FieldWrapper>
          );
        }
        if (cf.type === 'boolean') {
          const boolStr =
            val === true || val === 'نعم' || (typeof val === 'string' && val.toLowerCase() === 'true')
              ? 'نعم'
              : 'لا';
          return (
            <FieldWrapper key={cf.id} label={cf.label} required={cf.required}>
              <select
                value={boolStr}
                onChange={(e) => onChange(cf.id, e.target.value)}
                className={inputClass}
              >
                <option value="نعم">نعم</option>
                <option value="لا">لا</option>
              </select>
            </FieldWrapper>
          );
        }
        if (cf.type === 'auto') {
          return (
            <FieldWrapper key={cf.id} label={`${cf.label} (تلقائي)`}>
              <input
                type="text"
                readOnly
                value={String(rawCurrent || cf.defaultValue || '')}
                placeholder="يُولّد تلقائياً عند الحفظ"
                className={`${inputClass} bg-slate-50 font-mono text-xs dark:bg-slate-800/50`}
              />
            </FieldWrapper>
          );
        }
        if (cf.type === 'file') {
          return (
            <FieldWrapper key={cf.id} label={cf.label} required={cf.required}>
              <div className="space-y-1">
                <input
                  type="file"
                  required={cf.required && !String(val || '').trim()}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onChange(cf.id, f.name);
                  }}
                  className={inputClass}
                />
                {val ? (
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <span className="truncate">الملف المسجل: {String(val)}</span>
                    <button
                      type="button"
                      onClick={() => onChange(cf.id, '')}
                      className="shrink-0 font-semibold text-red-600 hover:underline"
                    >
                      مسح
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-500">يُحفظ اسم الملف كمرجع خفيف داخل السجل.</span>
                )}
              </div>
            </FieldWrapper>
          );
        }

        const inputType =
          cf.type === 'number' || cf.type === 'percent' || cf.type === 'currency'
            ? 'number'
            : cf.type === 'date'
              ? 'date'
              : cf.type === 'time'
                ? 'time'
                : 'text';

        return (
          <FieldWrapper
            key={cf.id}
            label={`${cf.label}${cf.type === 'percent' ? ' (%)' : cf.type === 'currency' ? ' (مبلغ)' : cf.type === 'coords' ? ' (إحداثيات)' : ''}`}
            required={cf.required}
          >
            <input
              type={inputType}
              step={cf.type === 'number' || cf.type === 'percent' || cf.type === 'currency' ? 'any' : undefined}
              required={cf.required}
              min={cf.type === 'percent' ? 0 : undefined}
              max={cf.type === 'percent' ? 100 : undefined}
              dir={cf.type === 'coords' ? 'ltr' : undefined}
              placeholder={cf.type === 'coords' ? '14.080, 44.475' : cf.defaultValue || undefined}
              value={String(val)}
              onChange={(e) => onChange(cf.id, e.target.value)}
              className={inputClass}
            />
          </FieldWrapper>
        );
      })}
    </div>
  );
};

export const ModalDrawer: React.FC<{
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}> = ({ open, title, onClose, children, wide = false }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`h-[100dvh] max-h-[100dvh] w-full max-w-full overflow-y-auto overscroll-y-contain bg-white px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl sm:px-5 dark:bg-slate-900 ${wide ? 'sm:max-w-3xl' : 'sm:max-w-xl'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-700">
          <h3 className="min-w-0 flex-1 text-base font-bold text-[#0F2537] dark:text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="إغلاق"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

// Reusable mandatory double-step delete confirmation before moving to Trash Bin (or permanent delete)
export const ConfirmDeleteButton: React.FC<{
  onConfirm: () => void;
  label?: string;
  firstConfirmLabel?: string;
  confirmLabel?: string;
  permanent?: boolean;
  className?: string;
}> = ({
  onConfirm,
  label = 'حذف',
  firstConfirmLabel,
  confirmLabel,
  permanent = false,
  className = 'rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300',
}) => {
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const step1Label = firstConfirmLabel || (permanent ? 'تأكيد أول: حذف نهائي؟' : 'تأكيد أول: نقل للسلة؟');
  const step2Label = confirmLabel || (permanent ? 'تأكيد ثانٍ: مسح للأبد' : 'تأكيد ثانٍ: نقل للسلة');

  if (step === 1) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setStep(2)}
          className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-amber-700"
        >
          {step1Label}
        </button>
        <button
          type="button"
          onClick={() => setStep(0)}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
        >
          إلغاء
        </button>
      </span>
    );
  }

  if (step === 2) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setStep(0);
            onConfirm();
          }}
          className="rounded-lg bg-red-700 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-800"
        >
          {step2Label}
        </button>
        <button
          type="button"
          onClick={() => setStep(0)}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
        >
          تراجع
        </button>
      </span>
    );
  }

  return (
    <button type="button" onClick={() => setStep(1)} className={className}>
      {label}
    </button>
  );
};

export const DynamicExtraFieldsList: React.FC<{
  values: string[];
  onChange: (next: string[]) => void;
}> = ({ values, onChange }) => {
  if (values.length === 0) return null;
  return (
    <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
      {values.map((val, idx) => (
        <div key={idx} className="flex items-center gap-2">
          <input
            type="text"
            value={val}
            onChange={(e) => {
              const next = [...values];
              next[idx] = e.target.value;
              onChange(next);
            }}
            placeholder="اكتب اسم أو رقم أو أي شيء"
            className={inputClass}
          />
          <button
            type="button"
            onClick={() => onChange(values.filter((_, i) => i !== idx))}
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-600 transition-colors hover:bg-red-50 hover:text-red-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-red-950/40 dark:hover:text-red-400"
            title="حذف هذا الحقل"
            aria-label="حذف هذا الحقل"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
};
