'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { formValues } from '@/lib/validation/parse'
import { runAction, type FormState } from '@/server/action-result'
import { requireAuth } from '@/server/auth/context'
import { createJob, transitionJob, updateJob } from '@/server/jobs/jobs'

/**
 * Job actions: form → plain object → service → revalidate. Permissions are the service's business
 * (CLAUDE.md rule 1), so a route or a test calling the service gets the same answer as this form.
 */

export async function createJobAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  let createdId: string | undefined

  const state = await runAction(async () => {
    const job = await createJob(await requireAuth(), formValues(formData))
    createdId = job.id
    revalidatePath('/jobs')
    revalidatePath('/dashboard')
  }, 'Job created.')

  if (state.ok && createdId) redirect(`/jobs/${createdId}`)
  return state
}

export async function transitionJobAction(
  jobId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runAction(async () => {
    await transitionJob(await requireAuth(), jobId, formValues(formData))
    revalidatePath('/jobs')
    revalidatePath(`/jobs/${jobId}`)
    revalidatePath('/dashboard')
  }, 'Job moved.')
}

export async function updateJobAction(
  jobId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runAction(async () => {
    await updateJob(await requireAuth(), jobId, formValues(formData))
    revalidatePath('/jobs')
    revalidatePath(`/jobs/${jobId}`)
  }, 'Job saved.')
}
