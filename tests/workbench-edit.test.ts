import { describe, expect, it } from 'vitest';
import { conflictingFields, updateEdit } from '../src/app/openmontage/[projectId]/state';

const source = {description:'原分镜描述', notes:'原备注', narration:'原旁白'};

describe('OpenMontage local shot edits', () => {
  it('preserves edited text when project data is refreshed independently', () => {
    const edit = updateEdit(undefined, source, 'description', '本地正在写的描述');
    const refreshed = {...source, notes:'新版备注'};
    expect({...refreshed, ...edit?.changes}).toEqual({...refreshed, description:'本地正在写的描述'});
    expect(conflictingFields(edit, refreshed)).toEqual([]);
  });

  it('requires review when the same field is also changed from disk', () => {
    const edit = updateEdit(undefined, source, 'description', '本地修改');
    expect(conflictingFields(edit, {...source, description:'另一窗口修改'})).toEqual(['description']);
    expect(conflictingFields(edit, {...source, description:'本地修改'})).toEqual([]);
  });

  it('removes an edit when the user returns its value to the current version', () => {
    const edit = updateEdit(undefined, source, 'description', '本地修改');
    expect(updateEdit(edit, source, 'description', source.description)).toBeUndefined();
  });
});
