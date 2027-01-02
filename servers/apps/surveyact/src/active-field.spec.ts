import { SurveyActivityService } from './surveyacts.service';

describe('offline assignment feed', () => {
  const page = jest.fn();
  const actor = jest.fn();
  const service = new SurveyActivityService({
    user: { findUniqueOrThrow: actor }, userProgress: { findMany: page },
  } as any, null as any, null as any);
  it('uses the authenticated worker and both boundaries of a WIB day', async () => {
    await expect(service.activeFieldBlocks('', '')).rejects.toThrow();
    actor.mockResolvedValue({ roles: ['User'], primaryRole: 'User' });
    page.mockResolvedValue([]);
    await service.activeFieldBlocks('abc', 'cursor', Date.parse('2027-01-01T17:00:00Z'));
    expect(page.mock.calls[0][0].where).toEqual({
      id: { gt: 'cursor' }, OR: [{ userId: 'abc' }], progressRole: 'PETUGAS',
      subSurveyActivity: { status: 'BERJALAN', startDate: { lt: new Date('2027-01-02T17:00Z') },
        endDate: { gte: new Date('2027-01-01T17:00Z') } },
    });
  });
  it('limits reviewers to personal assignments and pages without paths', async () => {
    actor.mockResolvedValue({ roles: ['User'], primaryRole: 'Supervisor' });
    page.mockResolvedValue(Array.from({length: 11}, (_, i) => ({
      id: String(i), subSurveyActivity: {}, samples: [{ photoPath: 'private/path' }],
    })));
    const result = JSON.parse(await service.activeFieldBlocks('sup', ''));
    expect(page.mock.calls[page.mock.calls.length-1][0].where.OR).toEqual([{userId:'sup'}, {superVisorId:'sup'}]);
    expect(result.items).toHaveLength(10);
    expect(result.next).toBe('9');
    expect(result.items[0].samples[0].photoPath).toBe(true);
  });
});
