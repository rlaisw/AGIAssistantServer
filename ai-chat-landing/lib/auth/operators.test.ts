import { describe, expect, it } from "vitest"
import { isOperator } from "./operators"
import type { Identity } from "./claims"

const identity = (email: string): Identity => ({
  oid: "00000000-0000-0000-0000-000000000000",
  tid: "00000000-0000-0000-0000-000000000000",
  displayName: "Operator",
  email,
  emailSource: "email",
  signedInAt: "2026-12-03T00:00:00.000Z",
})

describe("operator allow-list gate (spec 057)", () => {
  it("accepts an identity on the allow-list", () => {
    process.env.OPERATOR_EMAILS = "raymond.lai@tvb.com.hk"
    expect(isOperator(identity("raymond.lai@tvb.com.hk"))).toBe(true)
    delete process.env.OPERATOR_EMAILS
  })

  it("refuses an identity not on the allow-list", () => {
    process.env.OPERATOR_EMAILS = "raymond.lai@tvb.com.hk"
    expect(isOperator(identity("bill.test@tvb.com.hk"))).toBe(false)
    delete process.env.OPERATOR_EMAILS
  })

  it("fails closed: empty or unset allow-list denies everyone", () => {
    delete process.env.OPERATOR_EMAILS
    expect(isOperator(identity("raymond.lai@tvb.com.hk"))).toBe(false)
    process.env.OPERATOR_EMAILS = ""
    expect(isOperator(identity("raymond.lai@tvb.com.hk"))).toBe(false)
    process.env.OPERATOR_EMAILS = "   "
    expect(isOperator(identity("raymond.lai@tvb.com.hk"))).toBe(false)
    delete process.env.OPERATOR_EMAILS
  })

  it("accepts multiple comma-separated operators with whitespace", () => {
    process.env.OPERATOR_EMAILS =
      " raymond.lai@tvb.com.hk , operator.two@tvb.com.hk "
    expect(isOperator(identity("operator.two@tvb.com.hk"))).toBe(true)
    delete process.env.OPERATOR_EMAILS
  })

  it("normalizes case on comparison but keeps the env verbatim", () => {
    process.env.OPERATOR_EMAILS = "Raymond.Lai@TVB.com.hk"
    expect(isOperator(identity("raymond.lai@tvb.com.hk"))).toBe(true)
    expect(isOperator(identity("RAYMOND.LAI@TVB.COM.HK"))).toBe(true)
    delete process.env.OPERATOR_EMAILS
  })

  it("never matches on a partial or prefixed email", () => {
    process.env.OPERATOR_EMAILS = "raymond.lai@tvb.com.hk"
    expect(isOperator(identity("lai@tvb.com.hk"))).toBe(false)
    expect(isOperator(identity("xraymond.lai@tvb.com.hk"))).toBe(false)
    delete process.env.OPERATOR_EMAILS
  })
})
