import { Bird, Bug, Cat, Dog, Fish, Moon, Panda, Rabbit, Snail, Star, Turtle, Wand2, type LucideIcon } from 'lucide-react';
import { AVATARS } from '../../shared/types';

// Positional map over the stored AVATARS values; profiles keep their saved avatar key.
const AVATAR_ICONS: readonly LucideIcon[] = [Cat, Panda, Bird, Rabbit, Wand2, Dog, Fish, Turtle, Bug, Snail, Moon, Star];

export function AvatarIcon({ avatar, className }: { avatar?: string | null; className?: string }) {
  const index = AVATARS.indexOf((avatar ?? '') as (typeof AVATARS)[number]);
  const Icon = index >= 0 ? AVATAR_ICONS[index] : Moon;
  return <Icon className={className} aria-hidden="true" />;
}