// Every test starts with empty storage and an unmounted DOM.
import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'

afterEach(() => {
    cleanup()
    localStorage.clear()
    sessionStorage.clear()
})
