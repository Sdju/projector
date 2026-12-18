import {
  computed,
  inject,
  onBeforeUnmount,
  provide,
  type ComputedRef,
  type InjectionKey,
} from "vue";
import { tabReadoutKey } from "./tab-readout.ts";

/** Описание динамической секции боковой панели, жёстко связанной с открытой вкладкой. */
export interface TabSidebarSpec {
  /** Стабильный id секции; по умолчанию `tab-sidebar:${tabKey}`. */
  id?: string;
  /** Заголовок секции в полосе разделов и шапке панели. */
  title: string;
  /** Имя иконки раздела из ProjectorIcon. */
  icon: string;
  /** Идентификатор родительской секции для группировки в полосе разделов. */
  group?: string;
  /** Разместить в нижней служебной группе полосы разделов. */
  utility?: boolean;
}

export interface TabSidebarHost {
  /** Регистрирует секцию, связанную с вкладкой 1:1; возвращает снятие регистрации. */
  bind(tabKey: string, spec: TabSidebarSpec): () => void;
  /** DOM-контейнер панели секции для телепорта навигации вкладки. */
  target(sectionId: string): HTMLElement | undefined;
  /** Закрывает связанную секцию (и её вкладку с учётом beforeClose). */
  close?(sectionId: string): void;
}

const tabSidebarHostKey: InjectionKey<TabSidebarHost> = Symbol.for("projector.tab-sidebar-host");

/** Предоставляет дочерним вкладкам workspace возможность привязать свою боковую панель. */
export function provideTabSidebarHost(host: TabSidebarHost) {
  provide(tabSidebarHostKey, host);
}

/**
 * Привязывает навигацию текущей вкладки к динамической секции боковой панели IDE.
 * Вне workspace (например, на отдельной странице `/settings`) возвращает `attached: false`.
 */
export function useTabSidebar(spec: TabSidebarSpec): {
  attached: boolean;
  target: ComputedRef<HTMLElement | undefined>;
  close: () => void;
} {
  const host = inject(tabSidebarHostKey, undefined);
  const key = inject(tabReadoutKey, undefined);
  if (!host || !key) {
    return {
      attached: false,
      target: computed(() => undefined),
      close: () => {},
    };
  }
  const tabKey = key();
  const sectionId = spec.id ?? `tab-sidebar:${tabKey}`;
  const unbind = host.bind(tabKey, { ...spec, id: sectionId });
  onBeforeUnmount(unbind);
  return {
    attached: true,
    target: computed(() => host.target(sectionId)),
    close: () => host.close?.(sectionId),
  };
}
