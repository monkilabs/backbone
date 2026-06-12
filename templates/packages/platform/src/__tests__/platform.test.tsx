/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { Link, Image, PlatformProvider, usePathname, usePlatform } from '../react';
import type { PlatformAdapter } from '../types';

function Pathname() {
  return <span>{usePathname()}</span>;
}

describe('platform', () => {
  it('renders a plain anchor without a provider (default adapter)', () => {
    render(<Link href="/about">About</Link>);
    const anchor = screen.getByRole('link', { name: 'About' });
    expect(anchor).toHaveAttribute('href', '/about');
  });

  it('renders a plain img without a provider', () => {
    render(<Image src="/logo.png" alt="Logo" width={10} height={10} />);
    expect(screen.getByRole('img', { name: 'Logo' })).toHaveAttribute('src', '/logo.png');
  });

  it('default pathname is /', () => {
    render(<Pathname />);
    expect(screen.getByText('/')).toBeInTheDocument();
  });

  it('uses the injected adapter when provided', () => {
    const adapter: PlatformAdapter = {
      Link: ({ href, children }) => <a data-testid="host-link" href={`/host${href}`}>{children}</a>,
      Image: ({ alt }) => <img alt={alt} data-testid="host-image" />,
      usePathname: () => '/injected',
      useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
      useSearchParams: () => ({ get: () => null }),
      useParams: () => ({}),
      track: () => {},
      replaceUrl: () => {},
    };

    render(
      <PlatformProvider adapter={adapter}>
        <Link href="/about">About</Link>
        <Pathname />
      </PlatformProvider>,
    );

    expect(screen.getByTestId('host-link')).toHaveAttribute('href', '/host/about');
    expect(screen.getByText('/injected')).toBeInTheDocument();
  });

  it('exposes the full adapter via usePlatform', () => {
    let captured: PlatformAdapter | undefined;
    function Capture() {
      captured = usePlatform();
      return null;
    }
    render(<Capture />);
    expect(captured?.useParams()).toEqual({});
    expect(captured?.useSearchParams().get('x')).toBeNull();
  });
});
