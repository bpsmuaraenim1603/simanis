import { UsersService } from './users.service';
import { Role } from '@prisma/client';

function setup() {
  const user = { count: jest.fn().mockResolvedValue(30), findMany: jest.fn().mockResolvedValue([]) };
  const service = Object.assign(Object.create(UsersService.prototype), {
    prisma: { user, $transaction: (queries: Promise<unknown>[]) => Promise.all(queries) },
  }) as UsersService;
  return { service, user };
}

test.each(Object.values(Role))('filter kategori %s berlaku untuk jumlah dan halaman', async (primaryRole) => {
  const { service, user } = setup();
  await service.getUsersPage({ page: 2, pageSize: 25, primaryRole });
  expect(user.count).toHaveBeenCalledWith({ where: { primaryRole } });
  expect(user.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { primaryRole }, skip: 25, take: 25,
  }));
});

test('pencarian hak akses tetap dibatasi kategori utama', async () => {
  const { service, user } = setup();
  await service.getUsersPage({page: 1, pageSize: 25, primaryRole: Role.Admin, search: 'Keuangan'});
  expect(user.findMany.mock.calls[0][0].where).toEqual({
    primaryRole: Role.Admin,
    OR: expect.arrayContaining([{ roles: { has: Role.Keuangan } }]),
  });
  expect(user.count.mock.calls[0][0].where).toEqual(user.findMany.mock.calls[0][0].where);
});

test('semua kategori tidak membatasi hasil', async () => {
  const { service, user } = setup();
  await service.getUsersPage({ page: 1, pageSize: 25, primaryRole: null });
  expect(user.count).toHaveBeenCalledWith({ where: {} });
});

test('pencarian huruf a bukan filter enum Role', async () => {
  const { service, user } = setup();
  await service.getUsersPage({page:1, pageSize:25, search:'a'});
  const where = user.count.mock.calls[0][0].where;
  expect(where.OR).toContainEqual({name:{contains:'a',mode:'insensitive'}});
  expect(where.OR.some((item:any) => item.roles || item.primaryRole)).toBe(false);
  expect(user.findMany.mock.calls[0][0].where).toEqual(where);
});
