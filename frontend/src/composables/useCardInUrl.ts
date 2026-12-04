import type { MaybeRefOrGetter, Ref } from 'vue'
import { useOpenedInUrl } from '@/composables/useOpenedInUrl'
import { allCards, CARD_QUERY_KEY, type KanbanBoard } from '@/utils/kanban'
import { CARD_OPENED_STATE } from '@/utils/layerHistory'

interface CardInUrlOptions {
  board: Ref<KanbanBoard>
  // The card whose editor is open; null when none is.
  openedCardId: Ref<number | null>
  active: MaybeRefOrGetter<boolean>
  loaded: Ref<boolean>
}

// Keeps a board's open card in the URL (?card=), see useOpenedInUrl.
export function useCardInUrl({ board, openedCardId, active, loaded }: CardInUrlOptions) {
  useOpenedInUrl({
    key: CARD_QUERY_KEY,
    openedState: CARD_OPENED_STATE,
    items: () => allCards(board.value),
    titleOf: (card) => card.title,
    openedId: openedCardId,
    active,
    loaded,
    goneMessage: 'That card is no longer on this board',
  })
}
