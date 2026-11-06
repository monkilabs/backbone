import { createHash } from 'node:crypto';
import * as userSettings from '../userSettings';
import { fakeConvex } from './fakeConvex';

const MINUTE = 60 * 1000;
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

describe('getSettings', () => {
  it('returns the named settings, never the password-change code', async () => {
    const t = fakeConvex({ functions: { userSettings } });
    const user = t.insert('users', { email: 'ada@example.com' });
    t.insert('userSettings', {
      userId: user,
      locale: 'en',
      welcomeEmailSent: true,
      createdAt: 1,
      passwordChangeCode: sha256('24681357'),
      passwordChangeCodeExpiresAt: Date.now() + 10 * MINUTE,
    });

    const settings = await t.run(userSettings.getSettings, {}, { userId: user });

    // A session alone must not yield what proves access to the inbox.
    expect(settings).toEqual({ locale: 'en', welcomeEmailSent: true, createdAt: 1 });
  });

  it('returns null signed out, or before the settings exist', async () => {
    const t = fakeConvex({ functions: { userSettings } });
    const user = t.insert('users', { email: 'ada@example.com' });

    await expect(t.run(userSettings.getSettings, {}, { userId: null })).resolves.toBeNull();
    await expect(t.run(userSettings.getSettings, {}, { userId: user })).resolves.toBeNull();
  });
});
