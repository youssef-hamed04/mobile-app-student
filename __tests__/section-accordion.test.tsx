import { fireEvent, render } from '@testing-library/react-native';
import * as React from 'react';
import { Text } from 'react-native';

import { SectionAccordion } from '@/features/courses/components/SectionAccordion';
import type { CourseSection } from '@/types/domain';

jest.mock('@/hooks/use-translation', () => ({
  useTranslation: () => ({ t: (k: string) => k, language: 'en' }),
}));
jest.mock('@/hooks/use-theme', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('@/components/ui/Icon', () => ({ Icon: () => null }));
jest.mock('@/features/lessons/hooks', () => ({ useSectionAttachments: () => ({ data: [] }) }));
jest.mock('@/features/lessons/AttachmentRow', () => ({ AttachmentRow: () => null }));
jest.mock('../src/features/courses/components/LessonRow', () => ({
  LessonRow: (props: never) => mockLessonRow(props),
}));
const mockLessonRow = ({ lesson }: { lesson: { title: string } }) => <Text>{lesson.title}</Text>;

/** New objects every time, as a refetch of the course delivers them. */
const sections = () =>
  ['one', 'two'].map((id) => ({
    id,
    title: `Section ${id}`,
    lessonCount: 1,
    durationSeconds: 60,
    progressPercent: 0,
    locked: false,
    lessons: [{ id: `lesson-${id}`, title: `Lesson ${id}` }],
  })) as unknown as CourseSection[];

const accordion = (activeLessonId: string | null) => (
  <SectionAccordion
    sections={sections()}
    hasAccess
    activeLessonId={activeLessonId}
    onSelectLesson={jest.fn()}
  />
);

it('opens the section of the lesson being watched, and leaves it closed once the student closes it', () => {
  const view = render(accordion('lesson-two'));
  expect(view.getByText('Lesson one')).toBeTruthy();
  expect(view.getByText('Lesson two')).toBeTruthy();

  fireEvent.press(view.getByLabelText(/Section two/));
  expect(view.queryByText('Lesson two')).toBeNull();

  // The course is refetched (focus, a return from the portal): same lesson.
  view.rerender(accordion('lesson-two'));
  expect(view.queryByText('Lesson two')).toBeNull();
});

it('opens the section of a lesson that becomes active later', () => {
  const view = render(accordion(null));
  expect(view.queryByText('Lesson two')).toBeNull();
  view.rerender(accordion('lesson-two'));
  expect(view.getByText('Lesson two')).toBeTruthy();
});
