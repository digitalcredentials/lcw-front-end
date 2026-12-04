// What the Create account page shows while an account is being made (#289):
// one of three plain steps and how far along the work is. The work reports
// many more milestones than three (the passphrase key, the Spaces, each
// stage of the library's establishment ceremony); each one belongs to a
// step and moves the bar by an equal share. Nothing here reads a clock.

export const SIGNUP_STEPS = ['Securing your passphrase', 'Setting up your wallet', 'Finishing up'] as const

export interface SignupProgress {
  // Index into SIGNUP_STEPS
  step: 0 | 1 | 2
  label: (typeof SIGNUP_STEPS)[number]
  // 0 to 1: the share of milestones already behind the one being worked on;
  // 1 only once the account is ready
  fraction: number
}

export const SIGNUP_START: SignupProgress = { step: 0, label: SIGNUP_STEPS[0], fraction: 0 }

// signUp's own milestones, in the order it reaches them
export type SignupMilestone = 'passphrase' | 'storage' | 'identity' | 'register'

// The establishment stage from which the page says "Finishing up": the
// account's identity, keys and collections exist by then, and what is left
// re-reads and seals them
const FINISHING_FROM = 'account-log-read'
// signUp registers the account (the unlock-method registry and the back
// end's POST /register) in the ceremony's last window, just before this stage
const REGISTER_BEFORE = 'controller-promotion'

interface Milestone {
  key: string
  step: 0 | 1 | 2
}

// Every milestone in order. `establishmentStages` is the library's own
// ordered list, so a stage it adds later takes a place here without a
// change to this file.
export function signupMilestones(establishmentStages: readonly string[]): Milestone[] {
  const finishingAt = establishmentStages.indexOf(FINISHING_FROM)
  const milestones: Milestone[] = [
    { key: 'passphrase', step: 0 },
    { key: 'storage', step: 1 },
    { key: 'identity', step: 1 },
  ]
  let registerPlaced = false
  establishmentStages.forEach((stage, index) => {
    if (stage === REGISTER_BEFORE) {
      milestones.push({ key: 'register', step: 2 })
      registerPlaced = true
    }
    // After `register` every milestone is a finishing one, so the steps
    // never go back whatever the list holds
    milestones.push({ key: `establishment:${stage}`, step: registerPlaced || (finishingAt !== -1 && index >= finishingAt) ? 2 : 1 })
  })
  if (!registerPlaced) {
    milestones.push({ key: 'register', step: 2 })
  }
  return milestones
}

export interface SignupProgressTracker {
  // signUp has reached one of its own milestones
  reach(milestone: SignupMilestone): void
  // The establishment ceremony has reached one of its stages
  establishment(stage: string): void
  // The account is ready
  done(): void
}

// Turns the milestones the work reaches into SignupProgress reports. A
// milestone at or behind the furthest one reached reports nothing, and a
// name that is not in the list reports nothing, so the step and the
// fraction only move forward and no other text can be shown.
export function signupProgressTracker({
  establishmentStages,
  aliases = {},
  onProgress,
}: {
  establishmentStages: readonly string[]
  // Other names the library reports a stage under
  aliases?: Readonly<Record<string, string>>
  onProgress?: (progress: SignupProgress) => void
}): SignupProgressTracker {
  const milestones = signupMilestones(establishmentStages)
  let furthest = -1
  let finished = false
  const reachKey = (key: string) => {
    const index = milestones.findIndex((milestone) => milestone.key === key)
    if (finished || index <= furthest) {
      return
    }
    furthest = index
    const { step } = milestones[index]
    onProgress?.({ step, label: SIGNUP_STEPS[step], fraction: index / milestones.length })
  }
  return {
    reach: reachKey,
    establishment: (stage) => reachKey(`establishment:${aliases[stage] ?? stage}`),
    done: () => {
      if (!finished) {
        finished = true
        onProgress?.({ step: 2, label: SIGNUP_STEPS[2], fraction: 1 })
      }
    },
  }
}
