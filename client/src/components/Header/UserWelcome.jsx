import * as React from "react";
import { useTranslation } from '../../i18n';

export function UserWelcome({ name }) {
  const { t } = useTranslation('nav');
  return (
    <div className="flex z-0 flex-col self-stretch my-auto mr-auto ml-10 w-[90px]">
      <div className="text-xl font-semibold text-zinc-900">{t('header.hi', { name })}</div>
      <div className="text-xs text-stone-500">{t('header.welcomeBack')}</div>
    </div>
  );
}