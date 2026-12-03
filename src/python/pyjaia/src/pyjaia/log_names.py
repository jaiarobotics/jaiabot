class InvalidLogName(ValueError):
    pass


def validate_log_name(log_name: str) -> str:
    '''Returns `log_name` if it is a bare log file stem, otherwise raises InvalidLogName'''
    if (not isinstance(log_name, str) or not log_name or log_name.startswith('.') or '..' in log_name
            or any(c in log_name for c in '/\\*?[]\0')):
        raise InvalidLogName(f'Invalid log name: {log_name!r}')
    return log_name
