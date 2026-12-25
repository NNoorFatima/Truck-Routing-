class ProviderError(Exception):
    """An outside service failed. `busy` means it refused us for its usage limits, so waiting helps."""

    def __init__(self, message, busy=False):
        super().__init__(message)
        self.busy = busy
