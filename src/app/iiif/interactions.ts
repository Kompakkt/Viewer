import type { IIIFInteraction } from './model';

/** What running an interaction does in the scene. */
export interface InteractionEffects {
  /** shows or hides a model or light, or unmutes or mutes audio (by painting annotation id) */
  setVisible: (annotationId: string, visible: boolean) => void;
  /** plays an animation of a model once; a negative speed plays it backwards */
  startAnimation: (annotationId: string, name: string, speed: number) => void;
  /** pauses an animation of a model where it is */
  stopAnimation: (annotationId: string, name: string) => void;
  /** stops an animation of a model and returns it to its first frame */
  resetAnimation: (annotationId: string, name: string) => void;
  /** plays audio (an audio emitter) from where it was stopped, or from its beginning */
  startAudio: (annotationId: string) => void;
  /** pauses audio where it is */
  stopAudio: (annotationId: string) => void;
  /** stops audio and returns it to its beginning */
  resetAudio: (annotationId: string) => void;
}

export interface InteractionRunner {
  /** annotation ids of the models and comments that trigger at least one interaction */
  readonly triggers: ReadonlySet<string>;
  /** Runs the enabled interactions that target the annotation; returns how many ran. */
  trigger: (targetId: string) => number;
  /** whether the interaction (activating annotation) is currently enabled */
  isEnabled: (annotationId: string) => boolean;
  /** Enables or disables an interaction from outside, e.g. as a timeline has it at a time. */
  setEnabled: (annotationId: string, enabled: boolean) => void;
}

/**
 * Runs the interactive activating annotations of an imported scene (see IIIFInteraction).
 *
 * The interactions to run are chosen before any of them runs: one enabling another (e.g. the "off"
 * state of a switch, enabled by its "on" state) takes effect on the next trigger, not in the same one.
 * Within an interaction, steps and their actions run in document order.
 */
export const createInteractionRunner = (
  interactions: IIIFInteraction[],
  effects: InteractionEffects,
): InteractionRunner => {
  const ids = new Set(interactions.map(i => i.annotationId));
  const enabled = new Set(interactions.filter(i => !i.disabled).map(i => i.annotationId));
  const triggers = new Set(interactions.flatMap(i => i.targets));

  const trigger = (targetId: string) => {
    const toRun = interactions.filter(
      i => enabled.has(i.annotationId) && i.targets.includes(targetId),
    );
    for (const interaction of toRun) {
      for (const step of interaction.steps) {
        for (const action of step.actions) {
          switch (action) {
            case 'show':
            case 'hide':
              effects.setVisible(step.annotationId, action === 'show');
              break;
            case 'enable':
              if (ids.has(step.annotationId)) enabled.add(step.annotationId);
              break;
            case 'disable':
              enabled.delete(step.annotationId);
              break;
            // A step with an animation acts on a model, one without on audio (see the parser).
            case 'start':
              if (step.animation) {
                effects.startAnimation(
                  step.annotationId,
                  step.animation.name,
                  step.animation.speed ?? 1,
                );
              } else effects.startAudio(step.annotationId);
              break;
            case 'stop':
              if (step.animation) effects.stopAnimation(step.annotationId, step.animation.name);
              else effects.stopAudio(step.annotationId);
              break;
            case 'reset':
              if (step.animation) effects.resetAnimation(step.annotationId, step.animation.name);
              else effects.resetAudio(step.annotationId);
              break;
          }
        }
      }
    }
    return toRun.length;
  };

  return {
    triggers,
    trigger,
    isEnabled: id => enabled.has(id),
    setEnabled: (id, value) => {
      if (value && ids.has(id)) enabled.add(id);
      else if (!value) enabled.delete(id);
    },
  };
};
