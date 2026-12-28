import { Component } from "react";

// Runs before React changes the page for a new `on`: the last moment the page still stands as the reader sees it.
// An effect's cleanup comes too late for that, once the children's changes are already in the page.
export class BeforeCommit extends Component<{ on: unknown; run(): void }> {
  getSnapshotBeforeUpdate(last: Readonly<{ on: unknown }>) {
    if (last.on !== this.props.on) this.props.run();
    return null;
  }
  // React only takes a snapshot from a component that also has this method.
  componentDidUpdate() {}
  render() { return null; }
}
