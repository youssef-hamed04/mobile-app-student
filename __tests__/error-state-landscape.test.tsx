import { render } from '@testing-library/react-native';
import * as React from 'react';
import { StyleSheet } from 'react-native';

import { networkError } from '@/api/errors';
import { ErrorState } from '@/components/ui/ErrorState';

/**
 * Regression: in landscape the PDF reader's error message was taller than the
 * screen, and "Try again" was cut off at the bottom with nothing to scroll.
 */

const mockWindow = { width: 360, height: 800, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindow,
}));

const iconSize = () => {
  const view = render(<ErrorState error={networkError('unreachable')} onRetry={jest.fn()} />);
  const sizes = view
    .getByRole('alert')
    .children.map((c) => (typeof c === 'string' ? undefined : StyleSheet.flatten(c.props.style)?.width));
  view.unmount();
  return sizes[0];
};

describe('the error message', () => {
  it('uses its small layout on a screen as low as a phone in landscape', () => {
    Object.assign(mockWindow, { width: 360, height: 800 });
    const portrait = iconSize();
    Object.assign(mockWindow, { width: 800, height: 360 });
    const landscape = iconSize();
    expect([portrait, landscape]).toEqual([68, 52]);
  });
});
