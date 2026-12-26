// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Options = Record<string, unknown> & {
  callback: (token: string) => void;
  'expired-callback': () => void;
  'error-callback': (code: string) => unknown;
  'unsupported-callback': () => void;
};

/** Cloudflare's script: what it was asked for, and its widgets on the page. */
function cloudflare() {
  const widgets = new Map<string, Options>();
  const calls: string[] = [];
  let made = 0;
  const known = (call: string, id: string) => {
    calls.push(`${call} ${id}`);
    if (!widgets.has(id)) throw new Error(`Nothing to ${call} found for ${id}`);
  };
  return {
    widgets,
    calls,
    api: {
      render(_box: HTMLElement, options: Options) {
        const id = `w${++made}`;
        calls.push(`render ${id}`);
        widgets.set(id, options);
        return id;
      },
      reset: (id: string) => known('reset', id),
      remove(id: string) {
        known('remove', id);
        widgets.delete(id);
      },
    },
  };
}

const page = window as { turnstile?: unknown };
let width = 400;
let resized: (() => void) | undefined;
let cf: ReturnType<typeof cloudflare>;
let Form: (props: { siteKey?: string }) => React.JSX.Element;
let form: { renew: () => void };

const scripts = () => Array.from(document.head.querySelectorAll('script'));
const state = () => JSON.parse(screen.getByRole('status').textContent ?? '');
const only = () => {
  expect(cf.widgets.size).toBe(1);
  return [...cf.widgets.values()][0]!;
};
/** The script has arrived, or has not. */
const arrives = (what: 'load' | 'error') =>
  act(async () => {
    if (what === 'load') page.turnstile = cf.api;
    scripts()[0]!.dispatchEvent(new Event(what));
  });

beforeEach(async () => {
  cf = cloudflare();
  width = 400;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {
        resized = undefined;
      }
    },
  );
  // Each test starts as a new page does: with no script asked for yet.
  vi.resetModules();
  const { TurnstileWidget, useTurnstile } = await import('../react.js');
  Form = function Form({ siteKey }) {
    const check = useTurnstile(siteKey);
    form = check;
    const { enabled, token, ready, problem } = check;
    return (
      <>
        <TurnstileWidget check={check} theme="dark" language="cs" action="sign-up" className="check" />
        <output>{JSON.stringify({ enabled, token, ready, problem })}</output>
      </>
    );
  };
});

afterEach(() => {
  cleanup();
  delete page.turnstile;
  document.head.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('gives the token the widget gave, and says when the form can be sent', async () => {
  render(<Form siteKey="key" />);
  expect(scripts().map((script) => script.src)).toEqual(['https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit']);
  await arrives('load');
  expect(only()).toMatchObject({ sitekey: 'key', theme: 'dark', language: 'cs', action: 'sign-up', size: 'flexible', 'response-field': false });
  expect(state()).toEqual({ enabled: true, token: null, ready: false, problem: null });

  act(() => only().callback('token-1'));
  expect(state()).toEqual({ enabled: true, token: 'token-1', ready: true, problem: null });
});

it('drops the token and resets the widget on renew', async () => {
  render(<Form siteKey="key" />);
  await arrives('load');
  act(() => only().callback('token-1'));
  act(() => form.renew());
  expect(state()).toMatchObject({ token: null, ready: false });
  expect(cf.calls).toEqual(['render w1', 'reset w1']);

  act(() => only().callback('token-2'));
  expect(state()).toMatchObject({ token: 'token-2', ready: true });
});

it('drops an expired token', async () => {
  render(<Form siteKey="key" />);
  await arrives('load');
  act(() => only().callback('token-1'));
  act(() => only()['expired-callback']());
  expect(state()).toMatchObject({ token: null, ready: false, problem: null });
});

it('says what went wrong, until a token comes', async () => {
  render(<Form siteKey="key" />);
  await arrives('load');
  act(() => only().callback('token-1'));
  let handled: unknown;
  act(() => {
    handled = only()['error-callback']('300030');
  });
  expect(handled).toBe(true);
  expect(state()).toMatchObject({ token: null, ready: false, problem: '300030' });
  act(() => only().callback('token-2'));
  expect(state()).toMatchObject({ token: 'token-2', problem: null });
  act(() => only()['unsupported-callback']());
  expect(state()).toMatchObject({ token: null, problem: 'unsupported' });
});

it('says that the script did not load, and tries again on renew', async () => {
  render(<Form siteKey="key" />);
  await arrives('error');
  expect(state()).toMatchObject({ ready: false, problem: 'script-failed' });
  expect(scripts()).toEqual([]);

  act(() => form.renew());
  expect(scripts()).toHaveLength(1);
  await arrives('load');
  act(() => only().callback('token-1'));
  expect(state()).toMatchObject({ token: 'token-1', problem: null });
});

it('takes a script that loaded without its API for one that failed', async () => {
  render(<Form siteKey="key" />);
  await act(async () => void scripts()[0]!.dispatchEvent(new Event('load')));
  expect(state()).toMatchObject({ problem: 'script-failed' });
});

it('makes one widget when renew is called while the script is on its way', async () => {
  render(<Form siteKey="key" />);
  act(() => form.renew());
  await arrives('load');
  expect(scripts()).toHaveLength(1);
  expect(cf.calls).toEqual(['render w1']);
});

it('is off without a site key: no script, no widget, and nothing to wait for', () => {
  const { container } = render(<Form siteKey="" />);
  expect(state()).toEqual({ enabled: false, token: null, ready: true, problem: null });
  expect(scripts()).toEqual([]);
  expect(container.querySelector('.check')).toBeNull();
  act(() => form.renew());
  expect(state()).toMatchObject({ ready: true });
});

it('shares one script between two forms, and takes one that is there already', async () => {
  const { unmount } = render(
    <>
      <Form siteKey="key" />
      <Form siteKey="key" />
    </>,
  );
  expect(scripts()).toHaveLength(1);
  await arrives('load');
  expect(cf.widgets.size).toBe(2);
  unmount();

  await act(async () => void render(<Form siteKey="key" />));
  expect(scripts()).toHaveLength(1);
  expect(cf.widgets.size).toBe(1);
});

it('removes the widget with the form, and leaves it alone afterwards', async () => {
  const { unmount } = render(<Form siteKey="key" />);
  await arrives('load');
  unmount();
  expect(cf.calls).toEqual(['render w1', 'remove w1']);
  form.renew();
  expect(cf.calls).toEqual(['render w1', 'remove w1']);
});

it('makes no widget for a form that is gone before the script came', async () => {
  const { unmount } = render(<Form siteKey="key" />);
  unmount();
  await arrives('load');
  expect(cf.calls).toEqual([]);
});

it('ends with one working widget in strict mode', async () => {
  render(
    <StrictMode>
      <Form siteKey="key" />
    </StrictMode>,
  );
  await arrives('load');
  act(() => only().callback('token-1'));
  act(() => form.renew());
  expect(cf.calls.at(-1)).toBe(`reset ${[...cf.widgets.keys()][0]}`);
});

it('is compact where the form is narrow, and changes only when it has to', async () => {
  width = 280;
  render(<Form siteKey="key" />);
  await arrives('load');
  expect(only()['size']).toBe('compact');
  width = 290;
  act(() => resized?.());
  expect(cf.calls).toEqual(['render w1']);

  act(() => only().callback('token-1'));
  width = 600;
  await act(async () => resized?.());
  expect(only()['size']).toBe('flexible');
  expect(cf.calls).toEqual(['render w1', 'remove w1', 'render w2']);
  expect(state()).toMatchObject({ token: null, ready: false });
});

it('renders on the server with room for the widget', () => {
  expect(renderToString(<Form siteKey="key" />)).toContain('<div class="check" style="min-height:65px;line-height:0">');
});
