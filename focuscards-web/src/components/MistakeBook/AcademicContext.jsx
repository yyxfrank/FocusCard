import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useId, useState } from 'react';

const control = 'block w-full mt-1 rounded-md border border-gray-300 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-900';
const primary = 'rounded-md bg-blue-600 px-4 py-2 text-white disabled:opacity-50';
const normalized = value => value.trim().toLowerCase();
const contextValue = choice => choice?.mode === 'existing' ? `id:${choice.id}` : choice?.mode ?? '';

function ContextSelect({ label, value, onChange, options, disabled, mode, newName, onNewNameChange,
  newNameLabel, addLabel, canAdd, addDisabled, hint, placeholder = 'Not set' }) {
  const { t } = useTranslation();
  const id = useId();
  return <div className="min-w-0 text-sm">
    <label htmlFor={id} className="block">{t(label)}</label>
    <select id={id} className={`${control} mt-1`} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
      <option value="">{t(placeholder)}</option>
      {options.map(option => <option key={option.id} value={`id:${option.id}`}>
        {option.name}{option.archived_at ? ' (archived)' : ''}
      </option>)}
      {mode === 'new' && <option value="new">{newName.trim() ? t("Create “{}”", newName.trim()) : t(addLabel)}</option>}
      {mode !== 'new' && canAdd && <option value="add" disabled={addDisabled}>{t(addLabel)}</option>}
      <option value="clear">{t("Clear")}</option>
    </select>
    {mode === 'new' && <label className="mt-2 block text-xs">{t(newNameLabel)}
      <input className={`${control} mt-1`} autoFocus maxLength={100} value={newName} disabled={disabled}
        onChange={event => onNewNameChange(event.target.value)} />
    </label>}
    {hint && <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">{t(hint)}</p>}
  </div>;
}

export default function AcademicContext({ api, record, batchCount, disabled, save, openLibrary, clearFeedback, className }) {
  const { t } = useTranslation();
  const batch = batchCount != null;
  const [options, setOptions] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [year, setYear] = useState(() => record?.academic_year_id ? { mode: 'existing', id: record.academic_year_id } : null);
  const [course, setCourse] = useState(() => record?.course_id ? { mode: 'existing', id: record.course_id } : null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(false);
    api.academicOptions(controller.signal).then(value => {
      if (!controller.signal.aborted) setOptions(value);
    }).catch(() => {
      if (!controller.signal.aborted) setLoadError(true);
    });
    return () => controller.abort();
  }, [api, retry]);

  const years = options?.years ?? [];
  const allCourses = options?.courses ?? [];
  const yearName = year?.mode === 'new' ? year.name.trim() : '';
  const matchedYear = year?.mode === 'new' && yearName
    ? years.find(item => normalized(item.name) === normalized(yearName)) : null;
  const effectiveYearId = year?.mode === 'existing' ? year.id : matchedYear?.id ?? null;
  const hasYearSelection = Boolean(effectiveYearId) || (year?.mode === 'new' && yearName.length > 0);
  const courseOptions = effectiveYearId ? allCourses.filter(item => item.year_id === effectiveYearId) : [];
  const savedYear = years.find(item => item.id === record?.academic_year_id)
    ?? years.find(item => item.id === allCourses.find(course => course.id === record?.course_id)?.year_id);
  const savedCourse = allCourses.find(item => item.id === record?.course_id);
  const contextLabel = [savedYear?.name, savedCourse?.name].filter(Boolean).join(' / ');

  function changeYear(next) {
    clearFeedback?.();
    const nextName = next?.mode === 'new' ? next.name.trim() : '';
    const nextExisting = next?.mode === 'existing' ? next.id
      : nextName ? years.find(item => normalized(item.name) === normalized(nextName))?.id ?? null : null;
    setYear(next);
    setCourse(previous => {
      if (!previous) return previous;
      if (next?.mode === 'clear') return null;
      if (previous.mode === 'clear') return previous;
      if (next?.mode === 'new' && !nextExisting) return null;
      if (previous.mode !== 'existing') return null;
      const current = allCourses.find(item => item.id === previous.id);
      return current && nextExisting && current.year_id === nextExisting ? previous : null;
    });
  }

  function chooseYear(value) {
    if (value === 'add') changeYear({ mode: 'new', name: '' });
    else if (value.startsWith('id:')) changeYear({ mode: 'existing', id: value.slice(3) });
    else if (batch && value === 'clear') changeYear({ mode: 'clear' });
    else changeYear(null);
  }

  function chooseCourse(value) {
    clearFeedback?.();
    if (value === 'add') setCourse({ mode: 'new', name: '' });
    else if (value.startsWith('id:')) setCourse({ mode: 'existing', id: value.slice(3) });
    else if (batch && value === 'clear') setCourse({ mode: 'clear' });
    else setCourse(null);
  }

  const savedYearId = record?.academic_year_id ?? null;
  const savedCourseId = record?.course_id ?? null;
  const yearChanged = batch ? year != null : year?.mode === 'new'
    ? !matchedYear || matchedYear.id !== savedYearId
    : (year?.id ?? null) !== savedYearId;
  const courseChanged = batch ? course != null : course?.mode === 'new'
    ? !savedCourse || normalized(savedCourse.name) !== normalized(course.name)
      || (effectiveYearId != null && savedCourse.year_id !== effectiveYearId)
    : (course?.id ?? null) !== savedCourseId;
  const pendingYearName = year?.mode === 'new' && !yearName;
  const pendingCourseName = course?.mode === 'new' && !course.name.trim();
  const canSave = !disabled && !saving && (yearChanged || courseChanged)
    && !pendingYearName && !pendingCourseName && !(course?.mode === 'new' && !hasYearSelection);

  async function submit(event) {
    event.preventDefault();
    if (!canSave) return;
    const payload = {
      yearId: year?.mode === 'existing' ? year.id : null,
      yearName: year?.mode === 'new' ? yearName : null,
      courseId: course?.mode === 'existing' ? course.id : null,
      courseName: course?.mode === 'new' ? course.name.trim() : null,
    };
    if (batch) {
      await save({ ...payload, changeYear: yearChanged, changeCourse: courseChanged });
      return;
    }
    setSaving(true);
    try {
      const next = await save(payload);
      if (!next) return;
      setOptions(previous => {
        if (!previous) return previous;
        const nextYears = next.academic_year_id && !previous.years.some(item => item.id === next.academic_year_id)
          ? [...previous.years, { id: next.academic_year_id, name: payload.yearName, archived_at: null }]
          : previous.years;
        const nextCourses = next.course_id && !previous.courses.some(item => item.id === next.course_id)
          ? [...previous.courses, { id: next.course_id, year_id: next.academic_year_id, name: payload.courseName, archived_at: null }]
          : previous.courses;
        return { years: nextYears, courses: nextCourses };
      });
      setYear(next.academic_year_id ? { mode: 'existing', id: next.academic_year_id } : null);
      setCourse(next.course_id ? { mode: 'existing', id: next.course_id } : null);
      setRetry(value => value + 1);
    } finally {
      setSaving(false);
    }
  }

  return <form aria-label={batch ? t("Batch academic context") : t("Academic context")} className={className} onSubmit={submit}>
    <fieldset disabled={disabled || saving} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={batch ? undefined : 'academic-context-title'} className="font-semibold">
          {batch ? t("Batch Academic Context · {} selected", batchCount) : t("Academic Context")}
        </h2>
        {record && contextLabel && openLibrary && <button type="button"
          className="underline underline-offset-2" disabled={disabled || saving}
          onClick={() => openLibrary({ yearId: record.academic_year_id, courseId: record.course_id })}>
          {contextLabel} ↗
        </button>}
      </div>
      {loadError ? <p role="alert">{t("Couldn’t load academic years and courses.")}{' '}
        <button type="button" className="underline" onClick={() => { setLoadError(false); setRetry(value => value + 1); }}>{t("Retry")}</button>
      </p> : !options ? <p role="status">{t("Loading academic context…")}</p> : <>
        <div className="grid gap-3 sm:grid-cols-2">
          <ContextSelect label={t("Academic Year")} value={contextValue(year)} placeholder={batch ? t("No change") : t("Not set")}
            onChange={chooseYear} options={years} disabled={disabled || saving} mode={year?.mode}
            newName={year?.mode === 'new' ? year.name : ''}
            onNewNameChange={name => changeYear({ mode: 'new', name })}
            newNameLabel="New academic year name" addLabel={t("Add new academic year…")} canAdd />
          <ContextSelect label={t("Course")} value={contextValue(course)}
            placeholder={batch ? (hasYearSelection ? t("Keep courses in this year") : t("No change")) : t("Not set")}
            onChange={chooseCourse} options={courseOptions} mode={course?.mode}
            disabled={disabled || saving || (batch ? year?.mode === 'clear' : (!hasYearSelection && course?.mode !== 'existing'))}
            newName={course?.mode === 'new' ? course.name : ''}
            onNewNameChange={name => { clearFeedback?.(); setCourse({ mode: 'new', name }); }}
            newNameLabel="New course name" addLabel={t("Add new course…")} canAdd={hasYearSelection}
            addDisabled={!hasYearSelection} hint={batch && year?.mode === 'clear' ? t("Clearing the year also clears the course.")
              : !hasYearSelection ? (batch ? t("Choose an academic year to assign a course.") : t("Choose an academic year first."))
              : batch && !courseChanged ? t("Courses in other years will be cleared.") : null} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={primary} disabled={!canSave}>
            {saving ? t("Saving…") : batch ? t("Save batch academic context") : t("Save academic context")}
          </button>
        </div>
      </>}
    </fieldset>
  </form>;
}
