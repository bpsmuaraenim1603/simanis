import { checkSync } from './field-sync';
describe('Sinkronisasi lapangan', () => {
  const up: any = {
    id: 'b',
    subSurveyActivityId: 'a',
    progressRole: 'PETUGAS',
    userId: 'p',
    superVisorId: 'w',
  };
  const time = new Date('2026-12-01T01:00:00Z');
  const data = {
    identity: 'Simulasi',
    geoCapturedAt: time,
    geoLat: -2,
    geoLng: 105,
    cacahStatus: 'Selesai',
    approvalStatus: 'Menunggu',
  };
  const old = { id: 's', updatedAt: time, cacahStatus: 'Selesai' };
  const update = { updateSamples: [{ id: 's', ...data }] },
    add = { createSamples: [{ nus: '001', ...data }] };
  const approval = {
    updateSamples: [
      { id: 's', approvalStatus: 'Disetujui', identity: undefined },
    ],
  };
  function sync(
    input: any = update,
    prev: any = old,
    owner = 'p',
    actor = owner,
    review = false,
    status = 'AKTIF',
    file = false,
  ) {
    const db: any = {
      user: {
        findUnique: async () => ({ primaryRole: 'Supervisor', roles: [] }),
      },
      userSample: { findFirst: async () => prev },
      subSurveyActivity: { findUniqueOrThrow: async () => ({ status }) },
    };
    return checkSync(
      db,
      up,
      actor,
      input,
      { expected: time.toISOString(), owner, activityId: 'a', review },
      file,
    );
  }
  it('accepts a matching version', async () =>
    expect(sync()).resolves.toBeNull());
  it('allows a new NUS', async () =>
    expect(sync(add, null)).resolves.toBeNull());
  it('rejects duplicate NUS', async () =>
    expect(sync(add)).rejects.toThrow(/Nomor/));
  it('recognises a replay with a photo', async () => {
    const row = { ...old, ...data, photoPath: 'fake' };
    await expect(sync(add, row, 'p', 'p', false, 'AKTIF', true)).resolves.toBe(
      row,
    );
  });
  it('blocks different account', async () =>
    expect(sync(update, old, 'p', 'x')).rejects.toThrow(/Akun/));
  it('blocks reassignment', async () =>
    expect(sync(update, old, 'x')).rejects.toThrow(/penugasan/));
  it('blocks conflicting edits', async () =>
    expect(sync(update, { ...old, updatedAt: new Date(0) })).rejects.toThrow(
      /berubah/,
    ));
  it('locks approved samples', async () =>
    expect(
      sync(update, { ...old, approvalStatus: 'Disetujui' }),
    ).rejects.toThrow(/disetujui/));
  it('blocks closed activities', async () =>
    expect(sync(update, old, 'p', 'p', false, 'SELESAI')).rejects.toThrow(
      /selesai/,
    ));
  it('accepts assigned supervisor review', async () =>
    expect(sync(approval, old, 'w', 'w', true)).resolves.toBeNull());
  it('blocks unrelated supervisor', async () =>
    expect(sync(approval, old, 'x', 'x', true)).rejects.toThrow(/penugasan/));
  it('blocks response edits by supervisor', async () =>
    expect(sync(update, old, 'w', 'w', true)).rejects.toThrow(/persetujuan/));
});
