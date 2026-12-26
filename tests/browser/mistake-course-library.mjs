import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { startApp } from './mistake-fixture.mjs';
import { smallPdfWithPadding } from '../local-storage/file-fixtures.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });

async function saveFolder(page, name) {
  await page.getByLabel('Name', { exact: true }).fill(name);
  await button(page, 'Save folder').click();
  await button(page, 'Save folder').waitFor({ state: 'detached' });
}

async function newFolder(page, menuLabel, item, name) {
  await button(page, menuLabel).click();
  await page.getByRole('menuitem', { name: item }).click();
  await saveFolder(page, name);
}

test('folder explorer navigates, uploads into the selected folder and links mistakes both ways', { timeout: 120_000 }, async t => {
  const { addAccount, openPage, db } = await startApp(t);
  const owner = await addAccount('course_library');
  const page = await openPage('/?view=mistake-book', owner);
  await button(page, 'Course Library').click();

  await button(page, 'Category actions').click();
  await page.getByRole('menuitem', { name: 'New academic year' }).click();
  await saveFolder(page, 'IB');
  await newFolder(page, 'Actions for IB', 'New course', 'Control');
  await newFolder(page, 'Actions for Control', 'New resource type', 'Handouts');
  await newFolder(page, 'Actions for IB', 'New course', 'Materials');
  await newFolder(page, 'Actions for Materials', 'New resource type', 'Example Papers');

  const tree = page.getByRole('complementary', { name: 'Folder tree' });
  await tree.getByRole('button', { name: 'Handouts', exact: true }).click();
  const crumb = page.getByRole('navigation', { name: 'Folder path' });
  assert.match(await crumb.innerText(), /Course Library\s*\/\s*IB\s*\/\s*Control\s*\/\s*Handouts/);

  await button(page, 'Add PDF').click();
  await page.getByText('IB / Control / Handouts', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Document resource type', { exact: true }).count(), 0);
  const bytes = Buffer.from(await smallPdfWithPadding(20).arrayBuffer());
  await page.getByLabel('PDF file', { exact: true }).setInputFiles({ name: 'Practice.pdf', mimeType: 'application/pdf', buffer: bytes });
  await page.getByLabel('Document title').fill('Practice paper');
  await page.getByLabel('Source kind', { exact: true }).selectOption('official_handout');
  await button(page, 'Upload PDF').click();
  await button(page, 'View PDF').click();
  const viewer = page.getByRole('dialog', { name: 'Practice paper' });
  const sandbox = viewer.locator('iframe[title="Isolated PDF preview"]');
  await sandbox.contentFrame().getByRole('img', { name: 'PDF page 1' }).waitFor();
  assert.equal(await sandbox.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(await sandbox.evaluate(frame => frame.contentDocument), null);
  assert.equal(await sandbox.contentFrame().locator('object, embed').count(), 0);
  await button(viewer, 'Close PDF').click();
  const downloading = page.waitForEvent('download');
  await button(page, 'Download PDF').click();
  const downloaded = await downloading;
  assert.equal(downloaded.suggestedFilename(), 'Practice.pdf');
  assert.ok((await readFile(await downloaded.path())).equals(bytes));

  const capture = page.getByRole('textbox', { name: 'Quick capture' });
  for (const text of ['A derivative sign error', 'A physics approximation']) {
    await capture.fill(text);
    await button(page, 'Save to Inbox').click();
    await page.getByText('Saved to Inbox', { exact: true }).waitFor();
  }

  await button(page, 'Inbox').click();
  await page.getByRole('button', { name: /A derivative sign error/ }).click();
  await page.getByRole('heading', { name: 'Academic Context', exact: true }).waitFor();
  await page.getByLabel('Academic Year', { exact: true }).selectOption({ label: 'IB' });
  await page.getByLabel('Course', { exact: true }).selectOption({ label: 'Control' });
  await button(page, 'Save academic context').click();
  await page.getByText('Academic context saved.', { exact: true }).waitFor();
  await page.getByText('Linked Resources', { exact: true }).click();

  await button(page, '+ Link course material').click();
  const picker = page.getByRole('dialog', { name: 'Link course material' });
  await picker.getByRole('checkbox', { name: /Practice paper/ }).check();
  await button(picker, 'Link selected (1)').click();
  await picker.waitFor({ state: 'detached' });
  await page.getByText('IB / Control / Handouts · Official handout', { exact: true }).waitFor();
  await button(page, 'Edit locator').click();
  await page.getByLabel('Page number').fill('1');
  await page.getByLabel('Question locator').fill('Q1');
  await button(page, 'Save locator').click();
  await page.getByText('Page 1 · Question Q1', { exact: true }).waitFor();

  assert.equal(await button(page, 'Add citation with locator').count(), 0);
  // Existing records can have multiple locators for one PDF.
  await db.transaction(async tx => {
    await tx.exec('set local role authenticated');
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [owner.user.id]);
    await tx.query(`select mb_save_record_document(gen_random_uuid(), record_id, document_id, 1, 'Q2', null, null, false)
      from mb_record_documents where question = 'Q1'`);
  });
  const sourcesToggle = page.getByText('Linked Resources', { exact: true });
  await sourcesToggle.click();
  await page.getByRole('region', { name: 'Linked Resources' }).waitFor({ state: 'hidden' });
  await sourcesToggle.click();
  await page.getByText('Page 1 · Question Q2', { exact: true }).waitFor();
  await button(page, 'Add conflict note').click();
  await page.getByLabel('First citation').selectOption({ index: 1 });
  await page.getByLabel('Second citation').selectOption({ index: 1 });
  await page.getByLabel('Your assessment').fill('Check which approximation each question assumes.');
  await button(page, 'Save conflict note').click();
  await page.getByText('Check which approximation each question assumes.', { exact: true }).waitFor();
  await button(page, 'Back to Inbox').click();

  await button(page, 'Course Library').click();
  await page.getByRole('button', { name: 'Expand IB', exact: true }).click();
  await page.getByRole('button', { name: 'Expand Control', exact: true }).click();
  await tree.getByRole('button', { name: 'Handouts', exact: true }).click();
  await button(page, 'Manage document').click();
  await page.getByLabel('Document title').waitFor();
  for (const label of ['Author', 'Edition or date', 'Document notes']) {
    assert.equal(await page.getByLabel(label, { exact: true }).count(), 0);
  }
  const linked = page.getByRole('region', { name: 'Linked mistakes' });
  await linked.getByText('Linked Mistakes (1)', { exact: true }).waitFor();
  await linked.getByText('A derivative sign error', { exact: true }).waitFor();

  await button(linked, '+ Link existing mistake').click();
  const mistakePicker = page.getByRole('dialog', { name: 'Link existing mistake' });
  await mistakePicker.getByLabel('Search mistakes').fill('physics');
  await mistakePicker.getByRole('checkbox', { name: /A physics approximation/ }).check();
  await button(mistakePicker, 'Link selected (1)').click();
  await mistakePicker.waitFor({ state: 'detached' });
  await linked.getByText('Linked Mistakes (2)', { exact: true }).waitFor();
  await linked.getByText('A physics approximation', { exact: true }).waitFor();

  await button(linked, '+ Link existing mistake').click();
  const duplicatePicker = page.getByRole('dialog', { name: 'Link existing mistake' });
  await duplicatePicker.getByLabel('Search mistakes').fill('derivative');
  assert.equal(await duplicatePicker.getByRole('checkbox', { name: /A derivative sign error/ }).isDisabled(), true);
  await button(duplicatePicker, 'Cancel').click();

  page.once('dialog', dialog => dialog.accept());
  await linked.getByRole('listitem').filter({ hasText: 'A physics approximation' }).getByRole('button', { name: 'Unlink', exact: true }).click();
  await linked.getByText('Linked Mistakes (1)', { exact: true }).waitFor();
  assert.equal((await db.query("select count(*)::int as n from mb_record_documents l join mb_records r on r.id = l.record_id where r.captured_text = 'A physics approximation'")).rows[0].n, 0);

  await page.getByLabel('Document title').fill('Renamed paper');
  await page.getByLabel('Document resource type').selectOption({ label: 'IB / Materials / Example Papers' });
  await button(page, 'Save document').click();
  await page.getByText('Renamed paper', { exact: true }).waitFor();
  assert.match(await crumb.innerText(), /Course Library\s*\/\s*IB\s*\/\s*Materials\s*\/\s*Example Papers/);
  assert.equal((await db.query('select count(*)::int as n from mb_files')).rows[0].n, 1);
  assert.equal((await db.query('select count(distinct document_id)::int as n from mb_record_documents')).rows[0].n, 1);

  await page.getByLabel('Search documents').fill('Renamed');
  await page.getByRole('button', { name: /IB \/ Materials \/ Example Papers \/ Renamed paper/, exact: false }).click();
  const reopened = page.getByRole('dialog', { name: 'Renamed paper' });
  await reopened.waitFor();
  await button(reopened, 'Close PDF').click();

  await button(page, 'Manage document').click();
  const linkedAgain = page.getByRole('region', { name: 'Linked mistakes' });
  await linkedAgain.getByText('A derivative sign error', { exact: true }).waitFor();
  await button(linkedAgain, 'Open mistake').click();
  await page.getByText('Linked Resources', { exact: true }).click();
  const resources = page.getByRole('region', { name: 'Linked Resources' });
  await resources.getByText('Renamed paper', { exact: true }).first().waitFor();
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Remove conflict note').click();
  await page.getByText('Check which approximation each question assumes.', { exact: true }).waitFor({ state: 'detached' });
  assert.equal(await resources.getByRole('button', { name: 'Unlink', exact: true }).count(), 2);
  page.once('dialog', dialog => dialog.accept());
  await resources.getByRole('button', { name: 'Unlink', exact: true }).first().click();
  await resources.getByText('Page 1 · Question Q1', { exact: true }).waitFor({ state: 'detached' });
  page.once('dialog', dialog => dialog.accept());
  await button(resources, 'Unlink').click();
  await page.getByText('No linked resources.', { exact: true }).waitFor();
  assert.equal((await db.query('select count(*)::int as n from mb_record_documents')).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int as n from mb_documents')).rows[0].n, 1);

  await button(page, 'Back to Course Library').click();
  await button(page, 'Expand IB').click();
  await button(page, 'Expand Materials').click();
  await tree.getByRole('button', { name: 'Example Papers', exact: true }).click();
  page.once('dialog', dialog => dialog.dismiss());
  await button(page, 'Delete document').click();
  await page.getByText('Renamed paper', { exact: true }).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Delete document').click();
  await page.getByText('No documents in this resource type.', { exact: true }).waitFor();
  assert.deepEqual((await db.query('select state, charged_bytes from mb_files')).rows, [{ state: 'deleted', charged_bytes: 0 }]);
  assert.equal((await db.query('select count(*)::int as n from mb_documents')).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int as n from storage.objects where bucket_id = 'mistake-book'")).rows[0].n, 0);
});

test('academic context reuses Course Library folders and creates missing ones on save', { timeout: 90_000 }, async t => {
  const { addAccount, openPage, db } = await startApp(t);
  const owner = await addAccount('academic_context');
  const page = await openPage('/?view=mistake-book', owner);
  const capture = page.getByRole('textbox', { name: 'Quick capture' });
  for (const text of ['Mistake for new course', 'Mistake reusing context']) {
    await capture.fill(text);
    await button(page, 'Save to Inbox').click();
    await page.getByText('Saved to Inbox', { exact: true }).waitFor();
  }
  const record = async text => (await db.query('select * from mb_records where captured_text = $1', [text])).rows[0];
  const counts = async () => ({
    years: (await db.query('select count(*)::int as n from mb_years where user_id = $1', [owner.user.id])).rows[0].n,
    courses: (await db.query('select count(*)::int as n from mb_courses where user_id = $1', [owner.user.id])).rows[0].n,
  });

  await button(page, 'Inbox').click();
  await page.getByRole('button', { name: /Mistake for new course/ }).click();
  await page.getByRole('heading', { name: 'Academic Context', exact: true }).waitFor();
  const classification = page.getByRole('form', { name: 'Classification', exact: true });
  assert.equal(await classification.getByLabel('Subject', { exact: true }).count(), 0);
  assert.equal(await classification.getByLabel('Topic', { exact: true }).count(), 0);
  const context = page.getByRole('form', { name: 'Academic context', exact: true });
  assert.deepEqual(await counts(), { years: 0, courses: 0 });
  await context.getByLabel('Academic Year', { exact: true }).selectOption('add');
  await context.getByLabel('New academic year name', { exact: true }).fill('Part II');
  assert.match(await context.getByLabel('Academic Year', { exact: true }).locator('option:checked').textContent(), /Create “Part II”/);
  await context.getByLabel('Course', { exact: true }).selectOption('add');
  await context.getByLabel('New course name', { exact: true }).fill('Advanced Robotics');
  assert.deepEqual(await counts(), { years: 0, courses: 0 });
  assert.equal(await button(context, 'Save academic context').isDisabled(), false);
  await button(context, 'Save academic context').click();
  await page.getByText('Academic context saved.', { exact: true }).waitFor();
  assert.deepEqual(await counts(), { years: 1, courses: 1 });
  const { rows: [part] } = await db.query('select * from mb_years where user_id = $1', [owner.user.id]);
  const { rows: [robotics] } = await db.query('select * from mb_courses where user_id = $1', [owner.user.id]);
  assert.equal(part.name, 'Part II');
  assert.equal(robotics.name, 'Advanced Robotics');
  assert.equal(robotics.year_id, part.id);
  const first = await record('Mistake for new course');
  assert.equal(first.academic_year_id, part.id);
  assert.equal(first.course_id, robotics.id);
  await button(page, 'Part II / Advanced Robotics ↗').waitFor();
  await button(page, 'Back to Inbox').click();

  await page.getByRole('button', { name: /Mistake reusing context/ }).click();
  await page.getByRole('heading', { name: 'Academic Context', exact: true }).waitFor();
  const secondContext = page.getByRole('form', { name: 'Academic context', exact: true });
  await secondContext.getByLabel('Academic Year', { exact: true }).selectOption({ label: 'Part II' });
  await secondContext.getByLabel('Course', { exact: true }).selectOption({ label: 'Advanced Robotics' });
  await button(secondContext, 'Save academic context').click();
  await page.getByText('Academic context saved.', { exact: true }).waitFor();
  assert.deepEqual(await counts(), { years: 1, courses: 1 });
  const secondReused = await record('Mistake reusing context');
  assert.equal(secondReused.academic_year_id, part.id);
  assert.equal(secondReused.course_id, robotics.id);

  await secondContext.getByLabel('Academic Year', { exact: true }).selectOption('add');
  await secondContext.getByLabel('New academic year name', { exact: true }).fill('IA');
  await secondContext.getByLabel('Course', { exact: true }).selectOption('add');
  await secondContext.getByLabel('New course name', { exact: true }).fill('Engineering');
  await button(secondContext, 'Save academic context').click();
  await page.getByText('Academic context saved.', { exact: true }).waitFor();
  assert.deepEqual(await counts(), { years: 2, courses: 2 });
  const secondEdited = await record('Mistake reusing context');
  const { rows: [ia] } = await db.query("select * from mb_years where user_id = $1 and name = 'IA'", [owner.user.id]);
  const { rows: [engineering] } = await db.query("select * from mb_courses where user_id = $1 and name = 'Engineering'", [owner.user.id]);
  assert.equal(secondEdited.academic_year_id, ia.id);
  assert.equal(secondEdited.course_id, engineering.id);

  // Changing the year clears a course that belongs to another year.
  await secondContext.getByLabel('Academic Year', { exact: true }).selectOption({ label: 'Part II' });
  assert.equal(await secondContext.getByLabel('Course', { exact: true }).inputValue(), '');
  await secondContext.getByLabel('Academic Year', { exact: true }).selectOption({ label: 'IA' });
  await secondContext.getByLabel('Course', { exact: true }).selectOption({ label: 'Engineering' });
  assert.equal(await button(secondContext, 'Save academic context').isDisabled(), true);
  await button(page, 'Back to Inbox').click();

  // The saved academic context navigates directly to the course folder.
  await page.getByRole('button', { name: /Mistake for new course/ }).click();
  await button(page, 'Part II / Advanced Robotics ↗').click();
  const crumb = page.getByRole('navigation', { name: 'Folder path' });
  await page.getByRole('heading', { name: 'Course Library', exact: true }).waitFor();
  assert.match(await crumb.innerText(), /Course Library\s*\/\s*Part II\s*\/\s*Advanced Robotics/);
  await page.getByText('No documents yet. Add your first course resource.', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Documents (0)' }).waitFor();
  await page.getByRole('tab', { name: 'Related Mistakes (1)' }).click();
  const related = page.getByRole('list', { name: 'Related mistakes' });
  await related.getByText('Mistake for new course', { exact: true }).waitFor();
  assert.equal((await db.query('select count(*)::int as n from mb_record_documents where user_id = $1', [owner.user.id])).rows[0].n, 0);
});

test('mobile folder explorer drills into folders and shows documents', { timeout: 60_000 }, async t => {
  const { addAccount, openPage } = await startApp(t);
  const owner = await addAccount('course_library_mobile');
  const page = await openPage('/?view=mistake-book', owner, { viewport: { width: 425, height: 840 } });
  await button(page, 'Course Library').click();

  await button(page, 'Category actions').click();
  await page.getByRole('menuitem', { name: 'New academic year' }).click();
  await saveFolder(page, 'IA');
  await newFolder(page, 'Actions for IA', 'New course', 'Engineering');
  await newFolder(page, 'Actions for Engineering', 'New resource type', 'Lecture Notes');

  const tree = page.getByRole('complementary', { name: 'Folder tree' });
  const docs = page.getByRole('region', { name: 'Library documents' });
  assert.equal(await tree.isVisible(), false);
  assert.equal(await docs.isVisible(), true);
  await page.getByText('No documents in this resource type.', { exact: true }).waitFor();

  await button(page, '← Folders').click();
  assert.equal(await tree.isVisible(), true);
  assert.equal(await docs.isVisible(), false);
  await tree.getByRole('button', { name: 'Lecture Notes', exact: true }).click();
  assert.equal(await tree.isVisible(), false);
  assert.equal(await docs.isVisible(), true);
  assert.match(await page.getByRole('navigation', { name: 'Folder path' }).innerText(), /IA\s*\/\s*Engineering\s*\/\s*Lecture Notes/);
});
