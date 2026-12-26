'use client';

import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** Cloudflare's 'flexible' widget fills its box, but is never narrower than this. */
const FLEXIBLE_MIN_WIDTH = 300;

const SCRIPT_FAILED = 'script-failed';
const RENDER_FAILED = 'render-failed';
const UNSUPPORTED = 'unsupported';

/** Kept free from the start, so the form does not jump when the widget comes. A line height would add to it. */
const HEIGHT = { flexible: 65, compact: 140 };

/** The part of Cloudflare's `window.turnstile` used here. */
interface TurnstileApi {
  render(box: HTMLElement, options: Record<string, unknown>): string | null | undefined;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

function loaded(): TurnstileApi | undefined {
  const { turnstile } = window as { turnstile?: Partial<TurnstileApi> };
  // An element with the id "turnstile" is a `window.turnstile` too.
  return typeof turnstile?.render === 'function' ? (turnstile as TurnstileApi) : undefined;
}

let loading: Promise<TurnstileApi> | undefined;

/** Cloudflare's script, added to the page once. After a failure the next call tries again. */
function loadScript(): Promise<TurnstileApi> {
  const ready = loaded();
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      loading = undefined;
      script.remove();
      reject(new Error(SCRIPT_FAILED));
    };
    script.src = SCRIPT;
    script.async = true;
    script.addEventListener('error', fail);
    script.addEventListener('load', () => {
      const api = loaded();
      if (api) resolve(api);
      else fail();
    });
    document.head.append(script);
  });
  return loading;
}

/** What the hook and its widget share. */
interface Link {
  siteKey: string | undefined;
  setToken: (token: string | null) => void;
  setProblem: (problem: string | null) => void;
  restart: { current: (() => void) | null };
}

export interface Turnstile {
  /** False without a site key: there is no widget, and no token will come. */
  enabled: boolean;
  /** What the widget gave, for the server to check. Null until it does, and again once it expired. */
  token: string | null;
  /** The form can be sent: there is a token, or no widget to wait for. */
  ready: boolean;
  /**
   * Why there is no token yet: `script-failed` (offline, or a blocker),
   * `render-failed` (Cloudflare's script refused the site key or the action as
   * written), `unsupported` (the browser), or one of Cloudflare's error codes.
   * The widget keeps trying after most of those, and a token clears this.
   */
  problem: string | null;
  /**
   * Drops the token and asks for a new one. A token works once, and the widget
   * does not know that it was used: call this after each submission that the
   * form stays open for, refused or not.
   */
  renew: () => void;
  /** For `<TurnstileWidget check={…}>`. */
  link: Link;
}

/** The Turnstile check of one form. Without a site key it is off, and `ready` at once. */
export function useTurnstile(siteKey: string | undefined): Turnstile {
  const [token, setToken] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const restart = useRef<(() => void) | null>(null);
  const enabled = Boolean(siteKey);

  const renew = useCallback(() => {
    setToken(null);
    restart.current?.();
  }, []);
  const link = useMemo(() => ({ siteKey: siteKey || undefined, setToken, setProblem, restart }), [siteKey]);

  return { enabled, token, ready: !enabled || token !== null, problem, renew, link };
}

export interface TurnstileWidgetProps {
  /** What `useTurnstile` gave this form. */
  check: Pick<Turnstile, 'link'>;
  theme?: 'light' | 'dark' | 'auto';
  /** The page's language, such as `cs`. The browser's by default. */
  language?: string;
  /** Names the form in Cloudflare's analytics, and for `expectedAction` on the server. */
  action?: string;
  className?: string;
  style?: CSSProperties;
}

/**
 * Cloudflare's widget, as wide as the form it stands in: 'flexible', or
 * 'compact' where the form is narrower than that goes. Renders nothing without a
 * site key.
 */
export function TurnstileWidget({ check, theme = 'auto', language = 'auto', action, className, style }: TurnstileWidgetProps) {
  const { siteKey, setToken, setProblem, restart } = check.link;
  const box = useRef<HTMLDivElement>(null);
  // Unknown until measured, so that the widget is rendered once, at the size that fits.
  const [size, setSize] = useState<'flexible' | 'compact' | null>(null);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      // Hidden, as in a closed dialog: that says nothing of the size it will have, and the widget it has keeps its token.
      if (element.clientWidth === 0) return;
      setSize(element.clientWidth < FLEXIBLE_MIN_WIDTH ? 'compact' : 'flexible');
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [siteKey]);

  useEffect(() => {
    const element = box.current;
    if (!element || !siteKey || !size) return;
    let gone = false;
    let api: TurnstileApi | undefined;
    let widgetId: string | null | undefined;

    const failed = (problem: string) => {
      setToken(null);
      setProblem(problem);
    };
    const start = async () => {
      try {
        api = await loadScript();
      } catch {
        if (!gone) failed(SCRIPT_FAILED);
        return;
      }
      // Two calls can wait for one script: the second finds the first one's widget.
      if (gone || widgetId) return;
      try {
        widgetId = api.render(element, {
          sitekey: siteKey,
          size,
          theme,
          language,
          action,
          // The token goes out with `token`, not in a hidden field of the form.
          'response-field': false,
          callback: (token: string) => {
            setToken(token);
            setProblem(null);
          },
          'expired-callback': () => setToken(null),
          // "Handled": without it Cloudflare's script throws the code into the page as well.
          'error-callback': (code: unknown) => {
            failed(String(code));
            return true;
          },
          'unsupported-callback': () => failed(UNSUPPORTED),
        });
      } catch (error) {
        // It throws on a parameter it does not take, such as an action with a space. Its message says which one.
        console.error(error);
      }
      if (!widgetId) failed(RENDER_FAILED);
    };

    restart.current = () => {
      if (api && widgetId) api.reset(widgetId);
      else void start();
    };
    void start();
    return () => {
      gone = true;
      restart.current = null;
      // The next widget starts without this one's token and trouble.
      setToken(null);
      setProblem(null);
      if (api && widgetId) api.remove(widgetId);
    };
  }, [siteKey, size, theme, language, action, setToken, setProblem, restart]);

  if (!siteKey) return null;
  return <div ref={box} className={className} style={{ width: '100%', minHeight: HEIGHT[size ?? 'flexible'], lineHeight: 0, ...style }} />;
}
