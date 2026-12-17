import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as React from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { loadError } from '@/api/load-error';
import { NetworkBanner } from '@/components/feedback/NetworkBanner';
import { SCREEN_EDGES } from '@/components/layout/safe-edges';
import { IconButton } from '@/components/ui/Button';
import { Chip, ChipRow } from '@/components/ui/Chip';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Select } from '@/components/ui/Select';
import { Sheet } from '@/components/ui/Sheet';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { Spinner } from '@/components/ui/Spinner';
import { Text } from '@/components/ui/Text';
import { releaseFeatures } from '@/config/release-features';
import { useAuth } from '@/features/auth/AuthProvider';
import {
  useAcademicYears,
  useUniversities,
} from '@/features/auth/hooks';
import { progressionLabelKey } from '@/features/auth/study-type';
import type { CourseFilters } from '@/features/courses/api';
import { CourseCard } from '@/features/courses/components/CourseCard';
import { useCourseList } from '@/features/courses/hooks';
import { useListGutter } from '@/hooks/use-readable-width';
import { useTranslation } from '@/hooks/use-translation';
import type { CourseSummary } from '@/types/domain';

type Sort = NonNullable<CourseFilters['sort']>;

/**
 * Course catalogue.
 *
 * FlashList rather than FlatList: course cards are a fixed-ish height and the
 * catalogue can run to hundreds of items, where FlatList's recycling costs
 * show up as blank cells on mid-range Android. `estimatedItemSize` is measured
 * from the real card, not guessed.
 */
export default function CoursesScreen() {
  const { t } = useTranslation();
  // iPad: keeps the rows in a centred reading column; 16 on phones.
  const gutter = useListGutter();

  const [sort, setSort] = React.useState<Sort>('newest');
  const [freeOnly, setFreeOnly] = React.useState(false);
  const [universityId, setUniversityId] = React.useState<string | null>(null);
  const [academicYearId, setAcademicYearId] = React.useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = React.useState(false);

  // A teacher search result opens this tab as /courses?teacherId=…
  const router = useRouter();
  const { teacherId: teacherParam } = useLocalSearchParams<{ teacherId?: string }>();
  const teacherId = typeof teacherParam === 'string' && teacherParam ? teacherParam : null;

  const filters = React.useMemo<CourseFilters>(
    () => ({
      sort,
      free: freeOnly || undefined,
      universityId: universityId ?? undefined,
      academicYearId: academicYearId ?? undefined,
      teacherId: teacherId ?? undefined,
    }),
    [sort, freeOnly, universityId, academicYearId, teacherId]
  );

  const query = useCourseList(filters);
  const universities = useUniversities();
  // The year filter lists the signed-in student's own ladder (their
  // department's years or levels), not the platform-wide list.
  const { user } = useAuth();
  const years = useAcademicYears(user?.department?.id);
  const yearFilterLabel = years.data?.[0]?.kind
    ? t(progressionLabelKey(years.data[0], user?.department))
    : t('courses.filterYear');

  const items = query.data?.items ?? [];
  const activeFilterCount =
    (freeOnly ? 1 : 0) + (universityId ? 1 : 0) + (academicYearId ? 1 : 0) + (teacherId ? 1 : 0);

  const clearFilters = () => {
    setFreeOnly(false);
    setUniversityId(null);
    setAcademicYearId(null);
    if (teacherId) router.setParams({ teacherId: undefined });
  };

  const renderItem = React.useCallback(
    ({ item }: { item: CourseSummary }) => <CourseCard course={item} />,
    []
  );

  return (
    <SafeAreaView edges={SCREEN_EDGES} className="flex-1 bg-background">
      <NetworkBanner />

      <View className="flex-row items-center justify-between px-4 pb-1 pt-2">
        <Text variant="h2" accessibilityRole="header">
          {t('courses.title')}
        </Text>
        <View className="flex-row">
          <IconButton
            icon="filter"
            accessibilityLabel={t('courses.filters')}
            onPress={() => setFiltersOpen(true)}
          />
        </View>
      </View>

      <View className="pb-3">
        <ChipRow>
          <Chip
            label={t('courses.sortNewest')}
            selected={sort === 'newest'}
            onPress={() => setSort('newest')}
          />
          <Chip
            label={t('courses.sortPopular')}
            selected={sort === 'popular'}
            onPress={() => setSort('popular')}
          />
          {releaseFeatures.coursePrices ? (
            <Chip
              label={t('courses.filterFree')}
              selected={freeOnly}
              icon="price"
              onPress={() => setFreeOnly((v) => !v)}
            />
          ) : null}
          {activeFilterCount > 0 ? (
            <Chip label={t('courses.clearFilters')} icon="close" onPress={clearFilters} />
          ) : null}
        </ChipRow>
      </View>

      {query.isLoading ? (
        <View className="px-4">
          {[0, 1, 2].map((i) => (
            <CardSkeleton key={i} />
          ))}
        </View>
      ) : loadError(query) ? (
        <ErrorState error={loadError(query)} onRetry={() => void query.refetch()} />
      ) : (
        <FlashList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: 24 }}
          showsVerticalScrollIndicator={false}
          onRefresh={() => void query.refetch()}
          refreshing={query.isRefetching && !query.isFetchingNextPage}
          onEndReachedThreshold={0.6}
          onEndReached={() => {
            if (query.hasNextPage && !query.isFetchingNextPage) {
              void query.fetchNextPage();
            }
          }}
          ListHeaderComponent={
            items.length > 0 ? (
              <Text variant="caption" tone="muted" className="pb-3">
                {t('courses.resultsCount', { count: query.data?.total ?? items.length })}
              </Text>
            ) : null
          }
          ListEmptyComponent={
            <EmptyState
              icon="search"
              title={t('courses.empty.listTitle')}
              body={t('courses.empty.listBody')}
              actionLabel={activeFilterCount > 0 ? t('courses.clearFilters') : undefined}
              onAction={activeFilterCount > 0 ? clearFilters : undefined}
            />
          }
          ListFooterComponent={
            query.isFetchingNextPage ? (
              <View className="py-6">
                <Spinner size="small" />
              </View>
            ) : null
          }
        />
      )}

      <Sheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title={t('courses.filters')}
      >
        <View className="gap-4 pb-2">
          <Select
            label={t('courses.filterUniversity')}
            value={universityId}
            options={universities.data ?? []}
            onChange={setUniversityId}
            loading={universities.isLoading}
          />
          <Select
            label={yearFilterLabel}
            value={academicYearId}
            options={years.data ?? []}
            onChange={setAcademicYearId}
            loading={years.isLoading}
          />
          <Select
            label={t('courses.sortBy')}
            value={sort}
            options={[
              { value: 'newest', label: t('courses.sortNewest') },
              { value: 'popular', label: t('courses.sortPopular') },
              ...(releaseFeatures.coursePrices
                ? [
                    { value: 'priceLow', label: t('courses.sortPriceLow') },
                    { value: 'priceHigh', label: t('courses.sortPriceHigh') },
                  ]
                : []),
            ]}
            onChange={(v) => setSort(v as Sort)}
          />
        </View>
      </Sheet>
    </SafeAreaView>
  );
}
