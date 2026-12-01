import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../src/components/ErrorBoundary';
import { UpdatePrompt } from '../../src/components/UpdatePrompt';
import { resetUpdate, useUpdate } from '../../src/pwa/updateState';
import { strings } from '../../src/strings';

beforeEach(resetUpdate);
afterEach(cleanup);

describe('UpdatePrompt', () => {
  it('shows nothing until a new version is ready, in a live region screen readers announce', () => {
    render(<UpdatePrompt />);
    expect(screen.queryByRole('button')).toBeNull();
    const region = screen.getByRole('status');
    expect(region).toBeEmptyDOMElement();
    act(() => useUpdate.setState({ ready: true, accept: () => {} }));
    expect(region).toContainElement(screen.getByRole('button', { name: strings.update.ready }));
  });

  it('a tap on the prompt starts the update once', async () => {
    const accept = vi.fn();
    render(<UpdatePrompt />);
    act(() => useUpdate.setState({ ready: true, accept }));
    await userEvent.click(screen.getByRole('button', { name: strings.update.ready }));
    expect(accept).toHaveBeenCalledTimes(1);
  });

  it('stays reachable beside a crashed app (main.tsx renders it outside the ErrorBoundary)', () => {
    function Boom(): never {
      throw new Error('boom');
    }
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <>
        <ErrorBoundary onStartNew={async () => {}}>
          <Boom />
        </ErrorBoundary>
        <UpdatePrompt />
      </>,
    );
    act(() => useUpdate.setState({ ready: true, accept: () => {} }));
    expect(screen.getByText(strings.crash.message)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: strings.update.ready })).toBeInTheDocument();
  });
});
