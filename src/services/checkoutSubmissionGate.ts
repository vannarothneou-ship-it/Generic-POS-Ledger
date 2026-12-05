export class CheckoutSubmissionGate {
  private acquired = false;

  tryAcquire(): boolean {
    if (this.acquired) return false;
    this.acquired = true;
    return true;
  }

  release(): void {
    this.acquired = false;
  }
}
