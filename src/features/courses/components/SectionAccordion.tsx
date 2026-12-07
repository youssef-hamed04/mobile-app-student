import * as React from 'react';
import { LayoutAnimation, Platform, Pressable, UIManager, View } from 'react-native';

import { Badge } from '@/components/ui/Badge';
import { Icon } from '@/components/ui/Icon';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Text } from '@/components/ui/Text';
import { AttachmentRow } from '@/features/lessons/AttachmentRow';
import { useSectionAttachments } from '@/features/lessons/hooks';
import { useTheme } from '@/hooks/use-theme';
import { useTranslation } from '@/hooks/use-translation';
import { MIN_TOUCH_TARGET } from '@/theme/tokens';
import type { CourseSection, LessonSummary } from '@/types/domain';
import { formatDate, formatDuration } from '@/utils/format';

import { LessonRow } from './LessonRow';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

export interface SectionAccordionProps {
  sections: CourseSection[];
  hasAccess: boolean;
  /** Lesson currently being watched, highlighted in the list. */
  activeLessonId?: string | null;
  onSelectLesson: (lesson: LessonSummary) => void;
  /** Section id to expand initially; defaults to the first unlocked one. */
  initialExpandedId?: string | null;
}

/**
 * Renders whatever section structure the backend sends.
 *
 * There is no assumption anywhere about how many sections exist, what they
 * are called, or that a "midterm" exists at all — the array order from the
 * server is the display order, and section titles are plain strings from the
 * course configuration.
 */
export function SectionAccordion({
  sections,
  hasAccess,
  activeLessonId,
  onSelectLesson,
  initialExpandedId,
}: SectionAccordionProps) {
  const { t, language } = useTranslation();
  const { colors } = useTheme();

  const firstOpenable = React.useMemo(
    () => sections.find((s) => !s.locked)?.id ?? sections[0]?.id ?? null,
    [sections]
  );

  const [expanded, setExpanded] = React.useState<Set<string>>(() => {
    const initial = initialExpandedId ?? firstOpenable;
    return new Set(initial ? [initial] : []);
  });

  // Auto-expand the section containing the lesson being watched, once per
  // lesson: every refetch of the course brings new section objects, and
  // expanding on those re-opened a section the student had just closed.
  const [revealedLessonId, setRevealedLessonId] = React.useState<string | null>(null);
  if (activeLessonId && activeLessonId !== revealedLessonId) {
    const owner = sections.find((s) => s.lessons.some((l) => l.id === activeLessonId));
    if (owner) {
      setRevealedLessonId(activeLessonId);
      setExpanded((prev) => new Set(prev).add(owner.id));
    }
  }

  const toggle = (id: string) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <View className="gap-3">
      {sections.map((section, index) => {
        const open = expanded.has(section.id);
        const sectionLocked = section.locked || !hasAccess;

        return (
          <View
            key={section.id}
            className="overflow-hidden rounded-lg border border-border bg-surface"
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              accessibilityLabel={`${section.title}. ${t('common.lessonCount', {
                count: section.lessonCount,
              })}`}
              onPress={() => toggle(section.id)}
              className="flex-row items-center gap-3 px-4 py-3.5 active:bg-surface-alt"
              style={{ minHeight: MIN_TOUCH_TARGET }}
            >
              <View className="h-8 w-8 items-center justify-center rounded-md bg-primary-soft">
                <Text variant="label" tone="primary" forceLatin>
                  {index + 1}
                </Text>
              </View>

              <View className="flex-1">
                <View className="flex-row items-center gap-2">
                  <Text variant="bodyStrong" numberOfLines={2} className="flex-1">
                    {section.title}
                  </Text>
                  {section.locked ? (
                    <Icon name="lock" size={14} color={colors.subtle} />
                  ) : null}
                </View>

                <Text variant="caption" tone="muted" className="mt-0.5">
                  {t('common.lessonCount', { count: section.lessonCount })}
                  {' · '}
                  {formatDuration(section.durationSeconds, language)}
                </Text>

                {section.locked && section.unlocksAt ? (
                  <Badge
                    label={t('access.unlocksOn', {
                      date: formatDate(section.unlocksAt, language),
                    })}
                    tone="warning"
                    icon="clock"
                    className="mt-1.5 self-start"
                  />
                ) : null}

                {hasAccess && section.progressPercent > 0 ? (
                  <ProgressBar
                    percent={section.progressPercent}
                    size="xs"
                    className="mt-2"
                  />
                ) : null}
              </View>

              <Icon
                name={open ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={colors.muted}
              />
            </Pressable>

            {open ? (
              <View className="border-t border-border">
                {section.description ? (
                  <Text variant="caption" tone="muted" className="px-4 pb-1 pt-3">
                    {section.description}
                  </Text>
                ) : null}

                {section.lessons.length === 0 ? (
                  <Text variant="caption" tone="subtle" className="px-4 py-5 text-center">
                    {t('courses.empty.lessonsBody')}
                  </Text>
                ) : (
                  section.lessons.map((lesson, i) => (
                    <LessonRow
                      key={lesson.id}
                      lesson={lesson}
                      index={i + 1}
                      locked={sectionLocked && !lesson.isPreview}
                      active={lesson.id === activeLessonId}
                      onPress={() => onSelectLesson(lesson)}
                    />
                  ))
                )}

                {/* The section's OWN documents, below its lectures.
                
                    Kept visually distinct from a lecture's attachments
                    because they are a different thing with a different
                    access rule — a handout for the whole section rather than
                    for one lecture. Fetched only for the expanded section, so
                    a twelve-section course does not make twelve requests to
                    render a page nobody has opened yet. */}
                <SectionAttachments sectionId={section.id} expanded />
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/**
 * A section's own documents.
 *
 * Renders nothing at all when the section has none, which is the common case —
 * an empty heading on every section would be noise. The rows reuse
 * `AttachmentRow`, so a protected section handout opens through the same
 * secure viewer, with the same watermark, as a protected lecture handout: the
 * scope differs, the handling does not.
 */
function SectionAttachments({
  sectionId,
  expanded,
}: {
  sectionId: string;
  expanded: boolean;
}) {
  const { t } = useTranslation();
  const query = useSectionAttachments(sectionId, expanded);

  const rows = query.data ?? [];
  if (rows.length === 0) return null;

  return (
    <View className="mt-2 gap-1.5 border-t border-border px-4 pt-3">
      <Text variant="label" tone="muted">
        {t('lesson.sectionAttachments')}
      </Text>
      {rows.map((attachment) => (
        <AttachmentRow
          key={attachment.id}
          attachment={attachment}
          locked={attachment.locked}
        />
      ))}
    </View>
  );
}
